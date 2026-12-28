package com.bear27570.scoutingpro.storage

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale

/**
 * 7-character Luhn mod 32 invite code utility (6 random payload chars + 1 check char).
 * Byte-compatible Kotlin port of Backend's InviteCodeUtil.java.
 */
object InviteCodeUtil {
    const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    const val RADIX = 32
    const val PAYLOAD_LENGTH = 6
    const val CODE_LENGTH = 7

    private val random = SecureRandom()
    private val ambiguousSet = setOf('0', '1', 'I', 'O')

    enum class ValidationStatus {
        EMPTY,
        AMBIGUOUS_CHAR,
        INVALID_CHAR,
        LEGACY_6,
        INVALID_LENGTH,
        CHECKSUM_MISMATCH,
        VALID_V2
    }

    data class ValidationResult(
        val status: ValidationStatus,
        val normalizedCode: String,
        val ambiguousChars: Set<Char>
    ) {
        val isValidV2: Boolean get() = status == ValidationStatus.VALID_V2
        val isLegacy6: Boolean get() = status == ValidationStatus.LEGACY_6
    }

    fun generate(): String {
        val sb = StringBuilder(CODE_LENGTH)
        repeat(PAYLOAD_LENGTH) {
            sb.append(ALPHABET[random.nextInt(RADIX)])
        }
        val payload = sb.toString()
        return payload + computeCheckChar(payload)
    }

    fun computeCheckChar(payload6: String): Char {
        require(payload6.length == PAYLOAD_LENGTH) {
            "Payload must be exactly $PAYLOAD_LENGTH characters"
        }
        val upper = payload6.uppercase(Locale.ROOT)
        var factor = 2
        var sum = 0
        for (i in upper.length - 1 downTo 0) {
            val codePoint = ALPHABET.indexOf(upper[i])
            require(codePoint >= 0) {
                "Invalid invite code character: ${upper[i]}"
            }
            var addend = factor * codePoint
            factor = if (factor == 2) 1 else 2
            addend = (addend / RADIX) + (addend % RADIX)
            sum += addend
        }
        val remainder = sum % RADIX
        val checkCodePoint = (RADIX - remainder) % RADIX
        return ALPHABET[checkCodePoint]
    }

    fun upgradeLegacyCode(legacy6: String): String {
        val res = validate(legacy6)
        require(res.status == ValidationStatus.LEGACY_6) {
            "Code is not a valid legacy 6-character invite code: $legacy6"
        }
        return res.normalizedCode + computeCheckChar(res.normalizedCode)
    }

    fun deriveValidV2FromRaw(rawOrSeed: String?): String {
        val source = (rawOrSeed ?: "").trim().uppercase(Locale.ROOT)
        val payload = StringBuilder(PAYLOAD_LENGTH)
        for (c in source) {
            if (payload.length >= PAYLOAD_LENGTH) break
            val mapped = when (c) {
                '0' -> 'Z'
                '1' -> 'L'
                'I' -> 'J'
                'O' -> 'Q'
                else -> c
            }
            if (ALPHABET.indexOf(mapped) >= 0) {
                payload.append(mapped)
            }
        }
        if (payload.length < PAYLOAD_LENGTH) {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest(source.toByteArray(StandardCharsets.UTF_8))
            var idx = 0
            while (payload.length < PAYLOAD_LENGTH) {
                val b = digest[idx % digest.size].toInt() and 0xFF
                payload.append(ALPHABET[b % RADIX])
                idx++
            }
        }
        val payload6 = payload.toString()
        return payload6 + computeCheckChar(payload6)
    }

    fun normalize(raw: String?): String = (raw ?: "").trim().uppercase(Locale.ROOT)

    fun isValidV2(raw: String?): Boolean = validate(raw).isValidV2

    fun isLegacy6(raw: String?): Boolean = validate(raw).isLegacy6

    fun validate(raw: String?): ValidationResult {
        val normalized = normalize(raw)
        if (normalized.isEmpty()) {
            return ValidationResult(ValidationStatus.EMPTY, normalized, emptySet())
        }
        val ambiguous = LinkedHashSet<Char>()
        var hasInvalid = false
        for (c in normalized) {
            if (c in ambiguousSet) {
                ambiguous.add(c)
            } else if (ALPHABET.indexOf(c) < 0) {
                hasInvalid = true
            }
        }
        if (ambiguous.isNotEmpty()) {
            return ValidationResult(ValidationStatus.AMBIGUOUS_CHAR, normalized, ambiguous)
        }
        if (hasInvalid) {
            return ValidationResult(ValidationStatus.INVALID_CHAR, normalized, emptySet())
        }
        if (normalized.length == PAYLOAD_LENGTH) {
            return ValidationResult(ValidationStatus.LEGACY_6, normalized, emptySet())
        }
        if (normalized.length != CODE_LENGTH) {
            return ValidationResult(ValidationStatus.INVALID_LENGTH, normalized, emptySet())
        }
        val expected = computeCheckChar(normalized.substring(0, PAYLOAD_LENGTH))
        if (normalized[PAYLOAD_LENGTH] != expected) {
            return ValidationResult(ValidationStatus.CHECKSUM_MISMATCH, normalized, emptySet())
        }
        return ValidationResult(ValidationStatus.VALID_V2, normalized, emptySet())
    }
}

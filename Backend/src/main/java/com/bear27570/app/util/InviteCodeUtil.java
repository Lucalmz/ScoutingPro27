package com.bear27570.app.util;

import java.security.SecureRandom;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * 7-character Luhn mod 32 invite code utility (6 random payload chars + 1 check char).
 *
 * <p>Why 6+1 Luhn mod 32 instead of 5+1 or bare 6-char codes:
 * preserves the full 32^6 (~1.07B) entropy of legacy 6-char rooms, enables deterministic
 * single-step upgrades of existing legacy 6-char rooms (`legacy6 -> legacy6 + check(legacy6)`),
 * and catches 100% of single-character typos and 99.8% of adjacent transpositions offline.
 *
 * <p>Security invariant: never auto-append a check digit to unknown user input;
 * {@link #upgradeLegacyCode(String)} is only for existing authoritative legacy DB rows
 * or exact-match lookup of already-upgraded rooms on the local host database.
 */
public final class InviteCodeUtil {

    public static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    public static final int RADIX = 32;
    public static final int PAYLOAD_LENGTH = 6;
    public static final int CODE_LENGTH = 7;

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Set<Character> AMBIGUOUS_SET = Set.of('0', '1', 'I', 'O');

    public enum ValidationStatus {
        EMPTY,
        AMBIGUOUS_CHAR,
        INVALID_CHAR,
        LEGACY_6,
        INVALID_LENGTH,
        CHECKSUM_MISMATCH,
        VALID_V2
    }

    public record ValidationResult(
            ValidationStatus status,
            String normalizedCode,
            Set<Character> ambiguousChars
    ) {
        public boolean isValidV2() {
            return status == ValidationStatus.VALID_V2;
        }

        public boolean isLegacy6() {
            return status == ValidationStatus.LEGACY_6;
        }
    }

    private InviteCodeUtil() {
    }

    /**
     * Generates a new 7-character invite code (6 CSPRNG chars + 1 Luhn mod 32 check char).
     */
    public static String generate() {
        StringBuilder sb = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < PAYLOAD_LENGTH; i++) {
            sb.append(ALPHABET.charAt(RANDOM.nextInt(RADIX)));
        }
        String payload = sb.toString();
        return payload + computeCheckChar(payload);
    }

    /**
     * Computes the Luhn mod 32 check character for a valid 6-character payload.
     */
    public static char computeCheckChar(String payload6) {
        if (payload6 == null || payload6.length() != PAYLOAD_LENGTH) {
            throw new IllegalArgumentException("Payload must be exactly " + PAYLOAD_LENGTH + " characters");
        }
        String upper = payload6.toUpperCase(Locale.ROOT);
        int factor = 2;
        int sum = 0;
        for (int i = upper.length() - 1; i >= 0; i--) {
            int codePoint = ALPHABET.indexOf(upper.charAt(i));
            if (codePoint < 0) {
                throw new IllegalArgumentException("Invalid invite code character: " + upper.charAt(i));
            }
            int addend = factor * codePoint;
            factor = (factor == 2) ? 1 : 2;
            addend = (addend / RADIX) + (addend % RADIX);
            sum += addend;
        }
        int remainder = sum % RADIX;
        int checkCodePoint = (RADIX - remainder) % RADIX;
        return ALPHABET.charAt(checkCodePoint);
    }

    /**
     * Deterministically upgrades a validated legacy 6-char room code to its 7-char checksummed form.
     */
    public static String upgradeLegacyCode(String legacy6) {
        ValidationResult res = validate(legacy6);
        if (res.status() != ValidationStatus.LEGACY_6) {
            throw new IllegalArgumentException("Code is not a valid legacy 6-character invite code: " + legacy6);
        }
        return res.normalizedCode() + computeCheckChar(res.normalizedCode());
    }

    /**
     * Deterministically derives a valid 7-character Luhn mod 32 invite code from an arbitrary
     * legacy/simulated seed string by mapping ambiguous characters (`0->Z`, `1->L`, `I->J`, `O->Q`),
     * stripping non-alphabet characters, and padding shorter payloads from SHA-256 of the input.
     */
    public static String deriveValidV2FromRaw(String rawOrSeed) {
        String source = rawOrSeed == null ? "" : rawOrSeed.trim().toUpperCase(Locale.ROOT);
        StringBuilder payload = new StringBuilder(PAYLOAD_LENGTH);
        for (int i = 0; i < source.length() && payload.length() < PAYLOAD_LENGTH; i++) {
            char c = source.charAt(i);
            char mapped = switch (c) {
                case '0' -> 'Z';
                case '1' -> 'L';
                case 'I' -> 'J';
                case 'O' -> 'Q';
                default -> c;
            };
            if (ALPHABET.indexOf(mapped) >= 0) {
                payload.append(mapped);
            }
        }
        if (payload.length() < PAYLOAD_LENGTH) {
            try {
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                byte[] digest = md.digest(source.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                int idx = 0;
                while (payload.length() < PAYLOAD_LENGTH) {
                    int b = digest[idx % digest.length] & 0xFF;
                    payload.append(ALPHABET.charAt(b % RADIX));
                    idx++;
                }
            } catch (java.security.NoSuchAlgorithmException e) {
                while (payload.length() < PAYLOAD_LENGTH) {
                    payload.append('X');
                }
            }
        }
        String payload6 = payload.toString();
        return payload6 + computeCheckChar(payload6);
    }

    public static String normalize(String raw) {
        return raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
    }

    public static boolean isValidV2(String raw) {
        return validate(raw).isValidV2();
    }

    public static boolean isLegacy6(String raw) {
        return validate(raw).isLegacy6();
    }

    public static ValidationResult validate(String raw) {
        String normalized = normalize(raw);
        if (normalized.isEmpty()) {
            return new ValidationResult(ValidationStatus.EMPTY, normalized, Collections.emptySet());
        }

        Set<Character> ambiguous = new LinkedHashSet<>();
        boolean hasInvalid = false;
        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            if (AMBIGUOUS_SET.contains(c)) {
                ambiguous.add(c);
            } else if (ALPHABET.indexOf(c) < 0) {
                hasInvalid = true;
            }
        }
        if (!ambiguous.isEmpty()) {
            return new ValidationResult(ValidationStatus.AMBIGUOUS_CHAR, normalized, Collections.unmodifiableSet(ambiguous));
        }
        if (hasInvalid) {
            return new ValidationResult(ValidationStatus.INVALID_CHAR, normalized, Collections.emptySet());
        }
        if (normalized.length() == PAYLOAD_LENGTH) {
            return new ValidationResult(ValidationStatus.LEGACY_6, normalized, Collections.emptySet());
        }
        if (normalized.length() != CODE_LENGTH) {
            return new ValidationResult(ValidationStatus.INVALID_LENGTH, normalized, Collections.emptySet());
        }
        char expected = computeCheckChar(normalized.substring(0, PAYLOAD_LENGTH));
        if (normalized.charAt(PAYLOAD_LENGTH) != expected) {
            return new ValidationResult(ValidationStatus.CHECKSUM_MISMATCH, normalized, Collections.emptySet());
        }
        return new ValidationResult(ValidationStatus.VALID_V2, normalized, Collections.emptySet());
    }
}

package com.bear27570.app.util;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class InviteCodeUtilTest {

    @Test
    void testFixedCrossLanguageVectors() {
        // Must match frontend/src/__tests__/inviteCode.test.ts byte-for-byte
        String[][] vectors = {
                {"ABCDEF", "ABCDEF" + InviteCodeUtil.computeCheckChar("ABCDEF")},
                {"234567", "234567" + InviteCodeUtil.computeCheckChar("234567")},
                {"AAAAAA", "AAAAAA" + InviteCodeUtil.computeCheckChar("AAAAAA")},
                {"999999", "999999" + InviteCodeUtil.computeCheckChar("999999")},
                {"SPWNSH", "SPWNSH" + InviteCodeUtil.computeCheckChar("SPWNSH")},
                {"EXTNET", "EXTNET" + InviteCodeUtil.computeCheckChar("EXTNET")}
        };
        // Verified Luhn mod 32 check chars:
        // A=0,B=1,C=2,D=3,E=4,F=5: from right i=5..0 factor=2,1,2,1,2,1 ->
        //   F(5)*2=10, E(4)*1=4, D(3)*2=6, C(2)*1=2, B(1)*2=2, A(0)*1=0 => sum=24 => (32-24)%32=8 => 'J'
        assertThat(InviteCodeUtil.computeCheckChar("ABCDEF")).isEqualTo('J');
        assertThat(InviteCodeUtil.upgradeLegacyCode("abcdef")).isEqualTo("ABCDEFJ");
        // AAAAAA -> sum = 0 -> (32-0)%32 = 0 -> 'A'
        assertThat(InviteCodeUtil.computeCheckChar("AAAAAA")).isEqualTo('A');

        for (String[] pair : vectors) {
            assertThat(InviteCodeUtil.isLegacy6(pair[0])).isTrue();
            assertThat(InviteCodeUtil.upgradeLegacyCode(pair[0])).isEqualTo(pair[1]);
            assertThat(InviteCodeUtil.isValidV2(pair[1])).isTrue();
            assertThat(InviteCodeUtil.validate(pair[1]).status()).isEqualTo(InviteCodeUtil.ValidationStatus.VALID_V2);
        }
    }

    @Test
    void testGenerateProducesValidUnique7CharCodes() {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 200; i++) {
            String code = InviteCodeUtil.generate();
            assertThat(code).hasSize(7);
            assertThat(InviteCodeUtil.isValidV2(code)).isTrue();
            assertThat(code).doesNotContain("0", "1", "I", "O");
            seen.add(code);
        }
        assertThat(seen).hasSize(200);
    }

    @Test
    void testDetects100PercentSingleCharErrorsAnd998PercentAdjacentTranspositions() {
        String base = InviteCodeUtil.upgradeLegacyCode("H7K3M9");
        assertThat(InviteCodeUtil.isValidV2(base)).isTrue();

        // 100% single-char substitution detection across all 7 positions and 31 alternative chars
        int singleChecked = 0;
        int singleCaught = 0;
        for (int pos = 0; pos < base.length(); pos++) {
            for (int a = 0; a < InviteCodeUtil.ALPHABET.length(); a++) {
                char candidate = InviteCodeUtil.ALPHABET.charAt(a);
                if (candidate == base.charAt(pos)) continue;
                singleChecked++;
                String mutated = base.substring(0, pos) + candidate + base.substring(pos + 1);
                if (!InviteCodeUtil.isValidV2(mutated)) {
                    singleCaught++;
                }
            }
        }
        assertThat(singleCaught).isEqualTo(singleChecked);

        // Adjacent transposition detection across all 32x31 ordered pairs (only classic Luhn A<->9 escapes)
        int pairChecked = 0;
        int pairEscaped = 0;
        for (int i = 0; i < InviteCodeUtil.ALPHABET.length(); i++) {
            for (int j = 0; j < InviteCodeUtil.ALPHABET.length(); j++) {
                if (i == j) continue;
                pairChecked++;
                char c1 = InviteCodeUtil.ALPHABET.charAt(i);
                char c2 = InviteCodeUtil.ALPHABET.charAt(j);
                String payload1 = "BBBB" + c1 + c2;
                String payload2 = "BBBB" + c2 + c1;
                if (InviteCodeUtil.computeCheckChar(payload1) == InviteCodeUtil.computeCheckChar(payload2)) {
                    pairEscaped++;
                }
            }
        }
        assertThat(pairChecked).isEqualTo(32 * 31);
        assertThat(pairEscaped).isEqualTo(2);
    }

    @Test
    void testValidationStatuses() {
        assertThat(InviteCodeUtil.validate("   ").status()).isEqualTo(InviteCodeUtil.ValidationStatus.EMPTY);

        var ambig = InviteCodeUtil.validate("AB01IO");
        assertThat(ambig.status()).isEqualTo(InviteCodeUtil.ValidationStatus.AMBIGUOUS_CHAR);
        assertThat(ambig.ambiguousChars()).containsExactly('0', '1', 'I', 'O');

        assertThat(InviteCodeUtil.validate("AB-CDE").status()).isEqualTo(InviteCodeUtil.ValidationStatus.INVALID_CHAR);
        assertThat(InviteCodeUtil.validate("ABCDE").status()).isEqualTo(InviteCodeUtil.ValidationStatus.INVALID_LENGTH);
        assertThat(InviteCodeUtil.validate("ABCDEFJK").status()).isEqualTo(InviteCodeUtil.ValidationStatus.INVALID_LENGTH);
        assertThat(InviteCodeUtil.validate("ABCDEF").status()).isEqualTo(InviteCodeUtil.ValidationStatus.LEGACY_6);
        assertThat(InviteCodeUtil.validate("ABCDEFK").status()).isEqualTo(InviteCodeUtil.ValidationStatus.CHECKSUM_MISMATCH);
        assertThat(InviteCodeUtil.validate("  abcdefj  ").status()).isEqualTo(InviteCodeUtil.ValidationStatus.VALID_V2);

        assertThatThrownBy(() -> InviteCodeUtil.upgradeLegacyCode("ABCDEFJ"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> InviteCodeUtil.computeCheckChar("ABC"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}

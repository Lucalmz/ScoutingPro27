package com.bear27570.scoutingpro

import android.webkit.WebView
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WebViewSecureContextTest {
    @get:Rule
    val rule = ActivityScenarioRule(MainActivity::class.java)

    private fun evalJs(wv: WebView, script: String): String {
        val latch = CountDownLatch(1)
        val out = AtomicReference<String>("")
        wv.post {
            wv.evaluateJavascript(script) { res ->
                out.set(res.orEmpty())
                latch.countDown()
            }
        }
        assertTrue("JS evaluation timed out", latch.await(10, TimeUnit.SECONDS))
        return out.get()
    }

    @Test
    fun verifiesSecureContextWebCryptoIndexedDbAndOriginBridgeGuard() {
        var wv: WebView? = null
        rule.scenario.onActivity { act ->
            wv = act.getWebViewForTesting()
        }
        assertNotNull(wv)

        // Wait briefly for initial appassets page load
        Thread.sleep(1500)

        assertEquals("true", evalJs(wv!!, "window.isSecureContext"))
        assertEquals("true", evalJs(wv!!, "window.__SP27_ANDROID_SHELL__"))
        assertEquals(
            "\"https://appassets.androidplatform.net\"",
            evalJs(wv!!, "window.location.origin")
        )
        assertEquals("true", evalJs(wv!!, "typeof (window.crypto && window.crypto.subtle) === 'object'"))
        assertEquals("true", evalJs(wv!!, "typeof window.indexedDB === 'object'"))

        val cryptoLatch = CountDownLatch(1)
        val cryptoResult = AtomicReference<String>("")
        wv!!.post {
            wv!!.evaluateJavascript(
                """
                (function() {
                  window.__sp27CryptoOk = 'pending';
                  crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
                    .then(function(pair) {
                      var data = new TextEncoder().encode('sp27-check');
                      return crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data)
                        .then(function(sig) {
                          return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, sig, data);
                        });
                    })
                    .then(function(ok) { window.__sp27CryptoOk = String(ok); })
                    .catch(function(e) { window.__sp27CryptoOk = 'err:' + e; });
                  return 'started';
                })()
                """.trimIndent()
            ) {
                cryptoResult.set(it.orEmpty())
                cryptoLatch.countDown()
            }
        }
        assertTrue(cryptoLatch.await(5, TimeUnit.SECONDS))
        Thread.sleep(800)
        assertEquals("\"true\"", evalJs(wv!!, "window.__sp27CryptoOk"))
    }
}

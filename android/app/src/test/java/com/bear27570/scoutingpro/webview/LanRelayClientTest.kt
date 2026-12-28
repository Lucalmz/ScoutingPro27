package com.bear27570.scoutingpro.webview

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class LanRelayClientTest {
    private var server: MockWebServer? = null

    @AfterEach
    fun tearDown() {
        server?.shutdown()
        server = null
    }

    @Test
    fun `rejects non-RFC1918, metadata, loopback, octal, and hostname targets`() {
        assertTrue(LanRelayClient.isStrictRfc1918Ipv4("10.0.2.2"))
        assertTrue(LanRelayClient.isStrictRfc1918Ipv4("172.16.0.1"))
        assertTrue(LanRelayClient.isStrictRfc1918Ipv4("192.168.137.1"))

        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("169.254.169.254"))
        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("8.8.8.8"))
        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("127.0.0.1"))
        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("172.32.0.1"))
        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("010.0.0.1"))
        assertFalse(LanRelayClient.isStrictRfc1918Ipv4("internal.corp"))

        val relay = LanRelayClient()
        assertThrows(LanRelaySecurityException::class.java) {
            relay.setPairedHost(PairedLanHost("169.254.169.254", 80, "http"))
        }
        assertThrows(LanRelaySecurityException::class.java) {
            relay.setPairedHost(PairedLanHost("8.8.8.8", 8080, "http"))
        }
        assertThrows(LanRelaySecurityException::class.java) {
            relay.setPairedHost(PairedLanHost("127.0.0.1", 8080, "http"))
        }
        assertThrows(LanRelaySecurityException::class.java) {
            relay.setPairedHost(PairedLanHost("192.168.1.5", 99999, "http"))
        }

        val paired = PairedLanHost("192.168.1.5", 8080, "http")
        assertThrows(LanRelaySecurityException::class.java) {
            LanRelayClient.buildValidatedHttpUrl(paired, "http://8.8.8.8/api/events")
        }
        assertThrows(LanRelaySecurityException::class.java) {
            LanRelayClient.buildValidatedHttpUrl(paired, "/api/../system/secret@8.8.8.8")
        }
        assertThrows(LanRelaySecurityException::class.java) {
            LanRelayClient.buildValidatedWsUrl(paired, "/api/events")
        }
        assertEquals(
            "http://192.168.1.5:8080/api/events?userId=u1",
            LanRelayClient.buildValidatedHttpUrl(paired, "/api/events?userId=u1")
        )
        assertEquals(
            "ws://192.168.1.5:8080/ws/signal/ABC2345",
            LanRelayClient.buildValidatedWsUrl(paired, "/ws/signal/ABC2345")
        )
    }

    @Test
    fun `executeHttp disables redirects, returns lowercased refreshed token header, sends POST body, and wsOpen relays echo`() {
        val srv = MockWebServer()
        srv.start()
        server = srv

        // 1. Unpaired default relay must fail closed
        val strictRelay = LanRelayClient()
        assertThrows(LanRelaySecurityException::class.java) {
            strictRelay.executeHttp(LanHttpRequestParams(method = "GET", path = "/api/events"))
        }

        // Test real LanRelayClient against loopback MockWebServer via internal validator override
        val relay = LanRelayClient(baseClient = null) { candidate -> candidate }
        relay.setPairedHost(PairedLanHost(srv.hostName, srv.port, "http"))

        // 2. 302 redirect pointing to metadata IP MUST NOT be followed
        srv.enqueue(
            MockResponse()
                .setResponseCode(302)
                .addHeader("Location", "http://169.254.169.254/latest/meta-data/")
        )
        val redirectRes = relay.executeHttp(LanHttpRequestParams(method = "GET", path = "/api/events"))
        assertEquals(302, redirectRes.status)
        assertEquals(1, srv.requestCount)
        srv.takeRequest()

        // 3. POST JSON body + X-Refreshed-Token header propagation
        srv.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .addHeader("X-Refreshed-Token", "new-jwt-123")
                .setBody("""{"saved":true}""")
        )
        val postRes = relay.executeHttp(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/records",
                headers = mapOf("Authorization" to "Bearer old-jwt", "Content-Type" to "application/json"),
                body = """{"id":"r1"}"""
            )
        )
        assertEquals(200, postRes.status)
        assertEquals("new-jwt-123", postRes.headers["x-refreshed-token"])
        assertEquals("application/json", postRes.headers["content-type"])
        assertEquals("""{"saved":true}""", postRes.body)
        val recordedPost = srv.takeRequest()
        assertEquals("POST", recordedPost.method)
        assertEquals("Bearer old-jwt", recordedPost.getHeader("Authorization"))
        assertEquals("""{"id":"r1"}""", recordedPost.body.readUtf8())

        // 4. Real wsOpen / wsSend / wsClose echo through LanRelayClient
        srv.enqueue(
            MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    webSocket.send("echo:$text")
                }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, reason)
                }
            })
        )
        val openLatch = CountDownLatch(1)
        val msgLatch = CountDownLatch(1)
        val closeLatch = CountDownLatch(1)
        val received = AtomicReference<String>()

        relay.wsOpen("sock1", "/ws/signal/ROOM1") { type, payload, _, _ ->
            when (type) {
                "open" -> openLatch.countDown()
                "message" -> {
                    received.set(payload)
                    msgLatch.countDown()
                }
                "close" -> closeLatch.countDown()
            }
        }
        assertTrue(openLatch.await(5, TimeUnit.SECONDS))
        assertTrue(relay.wsSend("sock1", "ping-sp27"))
        assertTrue(msgLatch.await(5, TimeUnit.SECONDS))
        assertEquals("echo:ping-sp27", received.get())
        relay.wsClose("sock1", 1000, "done")
        assertTrue(closeLatch.await(5, TimeUnit.SECONDS))
    }
}

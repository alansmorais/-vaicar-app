package app.vaicar

import app.vaicar.data.CheckAccountRequest
import app.vaicar.data.LoginRequest
import app.vaicar.data.MigrateAccountRequest
import app.vaicar.data.RequestPinRequest
import app.vaicar.data.RolePinAuthRequest
import app.vaicar.data.RouteRepository
import app.vaicar.data.UpdateDriverLocationRequest
import app.vaicar.data.VaiCarApi
import app.vaicar.data.VaiCarApiClient
import app.vaicar.data.VaiCarSession
import app.vaicar.geo.GeoPoint
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class VaiCarApiAndRoutingTest {

    private lateinit var server: MockWebServer
    private lateinit var api: VaiCarApi
    private lateinit var originalOsrmUrl: String
    private lateinit var originalNominatimUrl: String

    @Before
    fun setUp() {
        originalOsrmUrl = RouteRepository.osrmBaseUrl
        originalNominatimUrl = RouteRepository.nominatimBaseUrl
        server = MockWebServer()
        server.start()
        val baseUrl = server.url("/").toString()
        api = VaiCarApiClient.createForBaseUrl(baseUrl)
        RouteRepository.osrmBaseUrl = baseUrl
        RouteRepository.nominatimBaseUrl = baseUrl
        VaiCarSession.clear()
    }

    @After
    fun tearDown() {
        RouteRepository.osrmBaseUrl = originalOsrmUrl
        RouteRepository.nominatimBaseUrl = originalNominatimUrl
        VaiCarSession.clear()
        server.shutdown()
    }

    @Test
    fun loginAndAuthenticatedSyncCarryBearerToken() = runTest {
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"token":"jwt-test-123","user":{"uid":"u1","email":"driver@vaicar.app","role":"driver"},"roles":["driver"]}"""
            )
        )
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"hasLiveLocation":true,"status":"DRIVER_ARRIVING","driverLocation":{"lat":-23.8041,"lng":-45.4022,"accuracy":12.0,"updatedAt":"2026-11-21T05:00:00Z"}}"""
            )
        )

        val login = api.login(LoginRequest("driver@vaicar.app", "123456"))
        assertTrue(login.success)
        assertEquals("jwt-test-123", login.token)

        VaiCarSession.token = login.token
        val loc = api.postRideDriverLocation(
            "ride-42",
            UpdateDriverLocationRequest(lat = -23.8041, lng = -45.4022, accuracy = 12.0)
        )
        assertTrue(loc.hasLiveLocation)
        assertEquals(-23.8041, loc.driverLocation!!.lat, 0.0001)

        server.takeRequest() // login
        val secondReq = server.takeRequest()
        assertEquals("Bearer jwt-test-123", secondReq.getHeader("Authorization"))
        assertEquals("/api/v1/rides/ride-42/driver-location", secondReq.path)
    }

    @Test
    fun drivingRouteParsesRawServerDirectionsJson() = runTest {
        // Real backend /api/v1/maps/directions returns raw JSON without {success:true}
        server.enqueue(
            MockResponse().setBody(
                """{"distanceKm":6.4,"durationMin":12,"encodedPolyline":"_p~iF~ps|U_ulLnnqC_mqNvxq`@","summary":"Rod. Dr. Manoel Hyppolito do Rego","fallback":false}"""
            )
        )

        val route = RouteRepository.getDrivingRoute(
            GeoPoint(-23.8055, -45.4011),
            GeoPoint(-23.7905, -45.5608),
            api = api
        )
        assertEquals("server", route.provider)
        assertEquals(6.4, route.distanceKm, 0.01)
        assertEquals(12, route.durationMinutes)
        assertEquals(3, route.coords.size)
    }

    @Test
    fun drivingRouteRejectsServerFallbackAndUsesRealOsrmGeometry() = runTest {
        // 1. Server returns fallback:true with empty polyline
        server.enqueue(
            MockResponse().setBody(
                """{"distanceKm":10.0,"durationMin":15,"encodedPolyline":"","fallback":true}"""
            )
        )
        // 2. OSRM fallback returns real road GeoJSON coordinates
        server.enqueue(
            MockResponse().setBody(
                """{"code":"Ok","routes":[{"distance":5200.0,"duration":600.0,"geometry":{"type":"LineString","coordinates":[[-45.4011,-23.8055],[-45.4100,-23.8020],[-45.4200,-23.7990]]}}]}"""
            )
        )

        val route = RouteRepository.getDrivingRoute(
            GeoPoint(-23.8055, -45.4011),
            GeoPoint(-23.7990, -45.4200),
            api = api
        )
        assertEquals("osrm", route.provider)
        assertEquals(3, route.coords.size)
        assertEquals(5.2, route.distanceKm, 0.05)
        assertEquals(10, route.durationMinutes)
    }

    @Test
    fun drivingRouteNeverFabricatesStraightLineWhenProvidersFail() = runTest {
        server.enqueue(MockResponse().setResponseCode(503))
        server.enqueue(MockResponse().setResponseCode(503))

        try {
            RouteRepository.getDrivingRoute(
                GeoPoint(-23.8055, -45.4011),
                GeoPoint(-23.7905, -45.5608),
                api = api
            )
            fail("Expected failure when both routing providers fail — must NEVER fabricate straight line")
        } catch (expected: Exception) {
            assertTrue(expected.message != null)
        }
    }

    @Test
    fun addressSearchFiltersLegacyPresetsAndMarksOperationalArea() = runTest {
        server.enqueue(
            MockResponse().setBody(
                """{
                  "success": true,
                  "data": [
                    {"description":"Praia Predefinida","placeId":"loc-maresias","lat":-23.79,"lng":-45.56},
                    {"description":"Av. Walkir Vergani, Boiçucanga, São Sebastião","placeId":"ChIJ123","lat":-23.7824,"lng":-45.6275},
                    {"description":"Av. Paulista, São Paulo","placeId":"ChIJ999","lat":-23.5614,"lng":-46.6559}
                  ]
                }"""
            )
        )

        val results = RouteRepository.searchAddresses("Walkir Vergani", api = api)
        assertEquals(2, results.size)
        assertFalse(results.any { it.placeId?.startsWith("loc-") == true })
        assertEquals(true, results[0].inOperationalArea)
        assertEquals(false, results[1].inOperationalArea)
    }

    @Test
    fun legacyAccountCheckPinMigrationAndDirectPinAuthWork() = runTest {
        // 1. Check legacy account needing migration
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"data":{"email":"antigo@vaicar.app","existsInFirestore":true,"hasFirebaseAuth":false,"role":"driver","name":"Motorista Antigo","needsMigration":true}}"""
            )
        )
        // 2. Request PIN
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"data":{"message":"PIN enviado para o e-mail cadastrado.","destination":"antigo@vaicar.app","emailDelivered":true}}"""
            )
        )
        // 3. Migrate account
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"data":{"message":"Conta migrada","uid":"drv-old-1","email":"antigo@vaicar.app","customToken":"ct-1","role":"driver"}}"""
            )
        )
        // 4. Direct PIN login for legacy passenger via WhatsApp phone
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"token":"jwt-pin-pass","passenger":{"uid":"pass-old-1","name":"Passageiro Antigo","email":"pass.antigo@vaicar.app","whatsapp":"12991112233"},"message":"Passageiro autenticado com sucesso via PIN."}"""
            )
        )
        // 5. Direct PIN login for legacy driver via WhatsApp phone
        server.enqueue(
            MockResponse().setBody(
                """{"success":true,"token":"jwt-pin-drv","driver":{"uid":"drv-old-1","name":"Motorista Antigo","email":"antigo@vaicar.app","whatsapp":"12998887766","status":"APPROVED"},"message":"PIN verificado com sucesso."}"""
            )
        )

        val check = api.checkAccount(CheckAccountRequest("antigo@vaicar.app"))
        assertTrue(check.success)
        assertTrue(check.data!!.needsMigration)
        assertEquals("Motorista Antigo", check.data!!.name)

        val pinReq = api.requestPin(RequestPinRequest("antigo@vaicar.app", "driver"))
        assertTrue(pinReq.success)
        assertTrue(pinReq.data!!.emailDelivered)

        val mig = api.migrateAccount(MigrateAccountRequest("antigo@vaicar.app", "654321", "NovaSenha123"))
        assertTrue(mig.success)
        assertEquals("drv-old-1", mig.data!!.uid)

        val passPin = api.passengerAuth(RolePinAuthRequest(phone = "12991112233", verificationCode = "123456"))
        assertTrue(passPin.success)
        assertEquals("jwt-pin-pass", passPin.token)
        assertEquals("Passageiro Antigo", passPin.passenger?.name)

        val drvPin = api.driverAuth(RolePinAuthRequest(phone = "12998887766", verificationCode = "654321"))
        assertTrue(drvPin.success)
        assertEquals("jwt-pin-drv", drvPin.token)
        assertEquals("APPROVED", drvPin.driver?.status)

        assertEquals("/api/v1/auth/check-account", server.takeRequest().path)
        assertEquals("/api/v1/auth/request-pin", server.takeRequest().path)
        assertEquals("/api/v1/auth/migrate-account", server.takeRequest().path)
        assertEquals("/api/v1/passengers/auth", server.takeRequest().path)
        assertEquals("/api/v1/drivers/auth", server.takeRequest().path)
    }
}

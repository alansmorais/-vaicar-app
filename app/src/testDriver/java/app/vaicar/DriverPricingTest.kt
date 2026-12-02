package app.vaicar

import app.vaicar.data.DriverCustomPricingDto
import app.vaicar.data.FixedRoutePricingDto
import app.vaicar.data.PlatformPricingFloorDto
import app.vaicar.data.UpdateDriverPricingRequest
import app.vaicar.data.VaiCarApi
import app.vaicar.data.VaiCarApiClient
import app.vaicar.data.VaiCarSession
import app.vaicar.flavor.DriverPricingValidator
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException

class DriverPricingTest {

    private lateinit var server: MockWebServer
    private lateinit var api: VaiCarApi

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        api = VaiCarApiClient.createForBaseUrl(server.url("/").toString())
        VaiCarSession.clear()
    }

    @After
    fun tearDown() {
        VaiCarSession.clear()
        server.shutdown()
    }

    @Test
    fun parseBrlInputSupportsPtBrCommaDotAndRejectsInvalidValues() {
        assertEquals(2.50, DriverPricingValidator.parseBrlInput("2,50")!!, 0.001)
        assertEquals(2.50, DriverPricingValidator.parseBrlInput("2.50")!!, 0.001)
        assertEquals(18.75, DriverPricingValidator.parseBrlInput("R$ 18,75")!!, 0.001)
        assertEquals(0.0, DriverPricingValidator.parseBrlInput("0,00")!!, 0.001)
        assertNull(DriverPricingValidator.parseBrlInput(""))
        assertNull(DriverPricingValidator.parseBrlInput("-5,00"))
        assertNull(DriverPricingValidator.parseBrlInput("abc"))
    }

    @Test
    fun validateFormEnforcesPlatformFloorAndPerMinuteRules() {
        val floor = PlatformPricingFloorDto(minimumFare = 10.0, perKmRate = 1.0, perMinuteRate = 0.0)

        val valid = DriverPricingValidator.validateForm(
            perKmText = "3,50",
            minimumFareText = "18,00",
            perMinuteText = "0,40",
            allowFixedRoutes = true,
            fixedRoutes = listOf(
                FixedRoutePricingDto(
                    id = "fr-1",
                    name = "Centro → Maresias",
                    originZone = "Centro",
                    destinationZone = "Maresias",
                    price = 85.0
                )
            ),
            floor = floor
        )
        assertTrue(valid.isValid)
        assertNotNull(valid.request)
        assertEquals(3.50, valid.request!!.perKmRate, 0.001)
        assertEquals(18.00, valid.request!!.minimumFare, 0.001)
        assertEquals(0.40, valid.request!!.perMinuteRate, 0.001)
        assertEquals(1, valid.request!!.fixedRoutes.size)

        val belowFloor = DriverPricingValidator.validateForm(
            perKmText = "0,50",
            minimumFareText = "5,00",
            perMinuteText = "-0,20",
            allowFixedRoutes = true,
            fixedRoutes = listOf(
                FixedRoutePricingDto(
                    id = "fr-bad",
                    name = "Centro → Maresias",
                    originZone = "Centro",
                    destinationZone = "Maresias",
                    price = 6.0
                )
            ),
            floor = floor
        )
        assertFalse(belowFloor.isValid)
        assertNotNull(belowFloor.perKmError)
        assertNotNull(belowFloor.minimumFareError)
        assertNotNull(belowFloor.perMinuteError)
        assertNotNull(belowFloor.fixedRoutesError)
        assertNull(belowFloor.request)
    }

    @Test
    fun validateFixedRouteDraftCreatesNormalizedRouteOrRejectsInvalidInput() {
        val ok = DriverPricingValidator.validateFixedRouteDraft(
            existingId = null,
            origin = "Centro",
            destination = "Maresias",
            priceText = "85,00",
            minFloor = 10.0
        )
        assertTrue(ok.isValid)
        assertEquals("Centro → Maresias", ok.route!!.name)
        assertEquals(85.0, ok.route!!.price, 0.001)

        val bad = DriverPricingValidator.validateFixedRouteDraft(
            existingId = null,
            origin = "",
            destination = "Maresias",
            priceText = "5,00",
            minFloor = 10.0
        )
        assertFalse(bad.isValid)
        assertNotNull(bad.originError)
        assertNotNull(bad.priceError)
    }

    @Test
    fun hasUnsavedChangesDetectsEditsAndClearsWhenMatchingSavedSnapshot() {
        val saved = DriverCustomPricingDto(
            minimumFare = 18.0,
            perKmRate = 3.5,
            perMinuteRate = 0.4,
            allowFixedRoutes = true,
            fixedRoutes = listOf(
                FixedRoutePricingDto("fr-1", "Centro → Maresias", "Centro", "Maresias", 85.0)
            )
        )

        assertFalse(
            DriverPricingValidator.hasUnsavedChanges(
                saved = saved,
                perKmText = "3,50",
                minimumFareText = "18,00",
                perMinuteText = "0,40",
                allowFixedRoutes = true,
                fixedRoutes = saved.fixedRoutes
            )
        )

        assertTrue(
            DriverPricingValidator.hasUnsavedChanges(
                saved = saved,
                perKmText = "4,00",
                minimumFareText = "18,00",
                perMinuteText = "0,40",
                allowFixedRoutes = true,
                fixedRoutes = saved.fixedRoutes
            )
        )

        assertTrue(
            DriverPricingValidator.hasUnsavedChanges(
                saved = saved,
                perKmText = "3,50",
                minimumFareText = "18,00",
                perMinuteText = "0,40",
                allowFixedRoutes = false,
                fixedRoutes = saved.fixedRoutes
            )
        )
    }

    @Test
    fun retrofitDriverPricingGetAndPutSyncWithAuthenticatedBearerToken() = runTest {
        VaiCarSession.token = "jwt-driver-pricing-1"

        // 1. GET /api/v1/drivers/pricing
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "success": true,
                  "data": {
                    "customPricing": {
                      "minimumFare": 15.0,
                      "perKmRate": 2.5,
                      "perMinuteRate": 0.3,
                      "allowFixedRoutes": true,
                      "fixedRoutes": [
                        {"id":"fr-1","name":"Centro → Maresias","originZone":"Centro","destinationZone":"Maresias","price":80.0}
                      ]
                    },
                    "platformFloor": {"minimumFare": 10.0, "perKmRate": 1.0, "perMinuteRate": 0.0},
                    "pickupPricing": {"pickupFeeEnabled": true, "pickupBaseFee": 1.5, "pickupPerKmRate": 1.25}
                  }
                }
                """.trimIndent()
            )
        )

        // 2. PUT /api/v1/drivers/pricing
        server.enqueue(
            MockResponse().setBody(
                """
                {
                  "success": true,
                  "data": {
                    "customPricing": {
                      "minimumFare": 20.0,
                      "perKmRate": 3.75,
                      "perMinuteRate": 0.45,
                      "allowFixedRoutes": true,
                      "fixedRoutes": [
                        {"id":"fr-1","name":"Centro → Maresias","originZone":"Centro","destinationZone":"Maresias","price":90.0}
                      ]
                    },
                    "platformFloor": {"minimumFare": 10.0, "perKmRate": 1.0, "perMinuteRate": 0.0},
                    "message": "Tarifas personalizadas atualizadas com sucesso!"
                  }
                }
                """.trimIndent()
            )
        )

        val getRes = api.driverPricing()
        assertTrue(getRes.success)
        assertEquals(15.0, getRes.data!!.customPricing!!.minimumFare, 0.001)
        assertEquals(2.5, getRes.data!!.customPricing!!.perKmRate, 0.001)
        assertEquals(1.25, getRes.data!!.pickupPricing!!.pickupPerKmRate, 0.001)

        val putRes = api.updateDriverPricing(
            UpdateDriverPricingRequest(
                minimumFare = 20.0,
                perKmRate = 3.75,
                perMinuteRate = 0.45,
                allowFixedRoutes = true,
                fixedRoutes = listOf(
                    FixedRoutePricingDto("fr-1", "Centro → Maresias", "Centro", "Maresias", 90.0)
                )
            )
        )
        assertTrue(putRes.success)
        assertEquals(20.0, putRes.data!!.customPricing!!.minimumFare, 0.001)
        assertEquals(3.75, putRes.data!!.customPricing!!.perKmRate, 0.001)
        assertEquals(90.0, putRes.data!!.customPricing!!.fixedRoutes.first().price, 0.001)

        val req1 = server.takeRequest()
        assertEquals("GET", req1.method)
        assertEquals("/api/v1/drivers/pricing", req1.path)
        assertEquals("Bearer jwt-driver-pricing-1", req1.getHeader("Authorization"))

        val req2 = server.takeRequest()
        assertEquals("PUT", req2.method)
        assertEquals("/api/v1/drivers/pricing", req2.path)
        assertEquals("Bearer jwt-driver-pricing-1", req2.getHeader("Authorization"))
        assertTrue(req2.body.readUtf8().contains("\"perKmRate\":3.75"))
    }

    @Test
    fun retrofitDriverPricingSurfacesServerRejectionErrors() = runTest {
        VaiCarSession.token = "jwt-driver-pricing-err"
        server.enqueue(
            MockResponse()
                .setResponseCode(400)
                .setBody("""{"success":false,"error":{"code":"VALIDATION_ERROR","message":"O valor por KM não pode ser menor que o piso da plataforma (R$ 1.00/km)."}}""")
        )

        var caughtCode = 0
        try {
            api.updateDriverPricing(
                UpdateDriverPricingRequest(
                    minimumFare = 15.0,
                    perKmRate = 0.5,
                    perMinuteRate = 0.0,
                    allowFixedRoutes = false,
                    fixedRoutes = emptyList()
                )
            )
        } catch (ex: HttpException) {
            caughtCode = ex.code()
        }
        assertEquals(400, caughtCode)
    }
}

package app.vaicar

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AttachMoney
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vaicar.data.FixedRoutePricingDto
import app.vaicar.data.PickupPricingSummaryDto
import app.vaicar.data.PlatformPricingFloorDto
import app.vaicar.flavor.DriverPricingContent
import app.vaicar.flavor.DriverPricingValidator
import app.vaicar.ui.components.StatusPill
import app.vaicar.ui.components.formatBrl
import app.vaicar.ui.theme.VaiCarColors
import app.vaicar.ui.theme.VaiCarTheme
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w412dp-h1260dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DriverPricingScreenshotTest {

    private fun renderToPng(fileName: String, content: @Composable () -> Unit) {
        val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val activity = controller.get()
        activity.setContent {
            VaiCarTheme {
                content()
            }
        }
        shadowOf(activity.mainLooper).idle()

        val root = activity.window.decorView
        val widthPx = 824   // 412dp @ xhdpi (2x)
        val heightPx = 2520 // 1260dp @ xhdpi (2x) — full scrollable screen including Save button
        val wSpec = View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY)
        val hSpec = View.MeasureSpec.makeMeasureSpec(heightPx, View.MeasureSpec.EXACTLY)
        root.measure(wSpec, hSpec)
        root.layout(0, 0, widthPx, heightPx)
        shadowOf(activity.mainLooper).idle()

        val bitmap = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        root.draw(canvas)

        val outDir = File(System.getenv("VAICAR_SCREENSHOT_DIR") ?: "build/driver-pricing-screenshots")
        outDir.mkdirs()
        val outFile = File(outDir, fileName)
        FileOutputStream(outFile).use { fos ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, fos)
        }
        assertTrue("Screenshot should be written and non-empty: ${outFile.absolutePath}", outFile.exists() && outFile.length() > 5_000)
        controller.pause().stop().destroy()
    }

    @Test
    fun captureDriverProfileEntryAndPricingScreens() {
        val floor = PlatformPricingFloorDto(minimumFare = 10.0, perKmRate = 1.0, perMinuteRate = 0.0)
        val routes = listOf(
            FixedRoutePricingDto("fr-1", "Centro → Maresias", "Centro", "Maresias", 85.0),
            FixedRoutePricingDto("fr-2", "Centro → Boiçucanga", "Centro", "Boiçucanga", 95.0)
        )

        // 1. Driver Profile entry card leading to Preços e Tarifas
        renderToPng("01-driver-profile-pricing-entry.png") {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(VaiCarColors.Background)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Perfil do Motorista", fontSize = 20.sp, fontWeight = FontWeight.Black, color = VaiCarColors.Forest)
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp),
                    color = VaiCarColors.EmeraldSoft,
                    border = BorderStroke(1.dp, VaiCarColors.Emerald)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = VaiCarColors.Emerald,
                                modifier = Modifier.size(40.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(Icons.Default.AttachMoney, contentDescription = null, tint = VaiCarColors.White)
                                }
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text("Preços e Tarifas", fontSize = 16.sp, fontWeight = FontWeight.Black, color = VaiCarColors.Forest)
                                Text(
                                    "${formatBrl(3.50)}/km • Mín. ${formatBrl(18.00)}",
                                    fontSize = 12.sp,
                                    color = VaiCarColors.Graphite
                                )
                            }
                        }
                        Icon(Icons.Default.ChevronRight, contentDescription = null, tint = VaiCarColors.Forest)
                    }
                }
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp),
                    color = VaiCarColors.White,
                    border = BorderStroke(1.dp, VaiCarColors.Border)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Carlos Motorista Parceiro", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = VaiCarColors.Forest)
                        Text("carlos@vaicar.app", fontSize = 13.sp, color = VaiCarColors.Muted)
                        StatusPill("Status: APPROVED", VaiCarColors.EmeraldSoft, VaiCarColors.EmeraldDark)
                        HorizontalDivider(color = VaiCarColors.SurfaceVariant)
                        Text("Veículo cadastrado", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest, fontSize = 13.sp)
                        Text("Toyota Corolla (2023) • Prata", fontSize = 13.sp)
                        Text("Placa: BRA2E19", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        // 2. Main Preços e Tarifas screen with configured rates + fixed routes
        renderToPng("02-driver-pricing-settings.png") {
            DriverPricingContent(
                loading = false,
                saving = false,
                loadError = null,
                feedbackMessage = null,
                feedbackIsError = false,
                isDirty = false,
                platformFloor = floor,
                pickupPricing = PickupPricingSummaryDto(pickupFeeEnabled = true, pickupPerKmRate = 1.25),
                perKmText = "3,50",
                minimumFareText = "18,00",
                perMinuteText = "0,40",
                allowFixedRoutes = true,
                fixedRoutes = routes,
                validation = null,
                onBackClick = {},
                onRefreshClick = {},
                onPerKmChange = {},
                onMinimumFareChange = {},
                onPerMinuteChange = {},
                onToggleFixedRoutes = {},
                onAddFixedRouteClick = {},
                onEditFixedRouteClick = {},
                onRequestRemoveFixedRoute = {},
                onSaveClick = {}
            )
        }

        // 3. Saved confirmation state (after backend confirms PUT /api/v1/drivers/pricing)
        renderToPng("03-driver-pricing-saved-confirmation.png") {
            DriverPricingContent(
                loading = false,
                saving = false,
                loadError = null,
                feedbackMessage = "Tarifas personalizadas atualizadas com sucesso!",
                feedbackIsError = false,
                isDirty = false,
                platformFloor = floor,
                pickupPricing = PickupPricingSummaryDto(pickupFeeEnabled = true, pickupPerKmRate = 1.25),
                perKmText = "4,00",
                minimumFareText = "20,00",
                perMinuteText = "0,50",
                allowFixedRoutes = true,
                fixedRoutes = listOf(routes.first().copy(price = 90.0)),
                validation = null,
                onBackClick = {},
                onRefreshClick = {},
                onPerKmChange = {},
                onMinimumFareChange = {},
                onPerMinuteChange = {},
                onToggleFixedRoutes = {},
                onAddFixedRouteClick = {},
                onEditFixedRouteClick = {},
                onRequestRemoveFixedRoute = {},
                onSaveClick = {}
            )
        }

        // 4. Inline validation error + unsaved badge state
        val badValidation = DriverPricingValidator.validateForm(
            perKmText = "0,50",
            minimumFareText = "5,00",
            perMinuteText = "0,40",
            allowFixedRoutes = true,
            fixedRoutes = routes,
            floor = floor
        )
        renderToPng("04-driver-pricing-validation.png") {
            DriverPricingContent(
                loading = false,
                saving = false,
                loadError = null,
                feedbackMessage = badValidation.perKmError,
                feedbackIsError = true,
                isDirty = true,
                platformFloor = floor,
                pickupPricing = PickupPricingSummaryDto(),
                perKmText = "0,50",
                minimumFareText = "5,00",
                perMinuteText = "0,40",
                allowFixedRoutes = true,
                fixedRoutes = routes,
                validation = badValidation,
                onBackClick = {},
                onRefreshClick = {},
                onPerKmChange = {},
                onMinimumFareChange = {},
                onPerMinuteChange = {},
                onToggleFixedRoutes = {},
                onAddFixedRouteClick = {},
                onEditFixedRouteClick = {},
                onRequestRemoveFixedRoute = {},
                onSaveClick = {}
            )
        }
    }
}

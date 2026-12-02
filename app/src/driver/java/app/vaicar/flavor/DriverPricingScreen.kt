package app.vaicar.flavor

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachMoney
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Route
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vaicar.data.DriverCustomPricingDto
import app.vaicar.data.FixedRoutePricingDto
import app.vaicar.data.PickupPricingSummaryDto
import app.vaicar.data.PlatformPricingFloorDto
import app.vaicar.data.UpdateDriverPricingRequest
import app.vaicar.data.VaiCarApiClient
import app.vaicar.ui.components.StatusPill
import app.vaicar.ui.components.extractApiError
import app.vaicar.ui.components.formatBrl
import app.vaicar.ui.theme.VaiCarColors
import app.vaicar.ui.theme.VaiCarTheme
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.abs
import kotlin.math.round

data class PricingFormValidation(
    val isValid: Boolean,
    val perKmError: String? = null,
    val minimumFareError: String? = null,
    val perMinuteError: String? = null,
    val fixedRoutesError: String? = null,
    val request: UpdateDriverPricingRequest? = null
)

data class FixedRouteDraftValidation(
    val isValid: Boolean,
    val originError: String? = null,
    val destinationError: String? = null,
    val priceError: String? = null,
    val route: FixedRoutePricingDto? = null
)

object DriverPricingValidator {
    fun round2(value: Double): Double = round(value * 100.0) / 100.0

    /**
     * Parses Brazilian Real numeric inputs such as "2,50", "2.50", "R$ 15,00".
     * Rejects blank, negative, NaN, infinite, or non-numeric strings.
     */
    fun parseBrlInput(raw: String): Double? {
        val cleaned = raw
            .replace("R$", "", ignoreCase = true)
            .replace(" ", "")
            .trim()
        if (cleaned.isEmpty()) return null
        val normalized = if (cleaned.contains(",") && cleaned.contains(".")) {
            cleaned.replace(".", "").replace(",", ".")
        } else {
            cleaned.replace(",", ".")
        }
        val parsed = normalized.toDoubleOrNull() ?: return null
        if (!parsed.isFinite() || parsed < 0.0) return null
        return round2(parsed)
    }

    fun formatDecimalPtBr(value: Double): String =
        String.format(Locale("pt", "BR"), "%.2f", value)

    fun validateForm(
        perKmText: String,
        minimumFareText: String,
        perMinuteText: String,
        allowFixedRoutes: Boolean,
        fixedRoutes: List<FixedRoutePricingDto>,
        floor: PlatformPricingFloorDto
    ): PricingFormValidation {
        val perKm = parseBrlInput(perKmText)
        val perKmError = when {
            perKm == null -> "Informe um preço por km numérico e não negativo."
            perKm < floor.perKmRate ->
                "O preço por km não pode ser menor que o piso da plataforma (${formatBrl(floor.perKmRate)}/km)."
            else -> null
        }

        val minFare = parseBrlInput(minimumFareText)
        val minFareError = when {
            minFare == null -> "Informe uma tarifa mínima numérica e válida."
            minFare < floor.minimumFare ->
                "A tarifa mínima não pode ser menor que o piso da plataforma (${formatBrl(floor.minimumFare)})."
            else -> null
        }

        val perMinute = if (perMinuteText.trim().isEmpty()) 0.0 else parseBrlInput(perMinuteText)
        val perMinuteError = when {
            perMinute == null -> "Informe um preço por minuto numérico e não negativo (ou 0,00)."
            perMinute < 0.0 -> "O preço por minuto deve ser zero ou positivo."
            else -> null
        }

        var fixedRoutesError: String? = null
        val cleanedRoutes = mutableListOf<FixedRoutePricingDto>()
        for (route in fixedRoutes) {
            val origin = route.originZone.trim()
            val dest = route.destinationZone.trim()
            val name = route.name.trim().ifEmpty {
                if (origin.isNotEmpty() && dest.isNotEmpty()) "$origin → $dest" else ""
            }
            if (name.isEmpty()) {
                fixedRoutesError = "Todas as rotas fixas precisam ter origem e destino preenchidos."
                break
            }
            if (!route.price.isFinite() || route.price < floor.minimumFare) {
                fixedRoutesError =
                    "O preço da rota \"$name\" não pode ser menor que ${formatBrl(floor.minimumFare)}."
                break
            }
            cleanedRoutes.add(
                route.copy(
                    name = name,
                    originZone = origin,
                    destinationZone = dest,
                    price = round2(route.price)
                )
            )
        }

        val isValid = perKmError == null &&
            minFareError == null &&
            perMinuteError == null &&
            fixedRoutesError == null &&
            perKm != null &&
            minFare != null &&
            perMinute != null

        return PricingFormValidation(
            isValid = isValid,
            perKmError = perKmError,
            minimumFareError = minFareError,
            perMinuteError = perMinuteError,
            fixedRoutesError = fixedRoutesError,
            request = if (isValid) {
                UpdateDriverPricingRequest(
                    minimumFare = minFare!!,
                    perKmRate = perKm!!,
                    perMinuteRate = perMinute!!,
                    allowFixedRoutes = allowFixedRoutes,
                    fixedRoutes = cleanedRoutes
                )
            } else {
                null
            }
        )
    }

    fun validateFixedRouteDraft(
        existingId: String?,
        origin: String,
        destination: String,
        priceText: String,
        minFloor: Double
    ): FixedRouteDraftValidation {
        val cleanOrigin = origin.trim()
        val cleanDest = destination.trim()
        val parsedPrice = parseBrlInput(priceText)

        val originError = if (cleanOrigin.isEmpty()) "Informe a origem (ex.: Centro)." else null
        val destError = if (cleanDest.isEmpty()) "Informe o destino (ex.: Maresias)." else null
        val priceError = when {
            parsedPrice == null -> "Informe um preço fixo válido em R$."
            parsedPrice < minFloor -> "O preço fixo deve ser pelo menos ${formatBrl(minFloor)}."
            else -> null
        }

        val ok = originError == null && destError == null && priceError == null && parsedPrice != null
        return FixedRouteDraftValidation(
            isValid = ok,
            originError = originError,
            destinationError = destError,
            priceError = priceError,
            route = if (ok) {
                FixedRoutePricingDto(
                    id = existingId?.takeIf { it.isNotBlank() } ?: "fr-${System.currentTimeMillis()}",
                    name = "$cleanOrigin → $cleanDest",
                    originZone = cleanOrigin,
                    destinationZone = cleanDest,
                    price = parsedPrice!!
                )
            } else {
                null
            }
        )
    }

    fun hasUnsavedChanges(
        saved: DriverCustomPricingDto?,
        perKmText: String,
        minimumFareText: String,
        perMinuteText: String,
        allowFixedRoutes: Boolean,
        fixedRoutes: List<FixedRoutePricingDto>
    ): Boolean {
        if (saved == null) return false
        val perKm = parseBrlInput(perKmText)
        val minFare = parseBrlInput(minimumFareText)
        val perMin = if (perMinuteText.trim().isEmpty()) 0.0 else parseBrlInput(perMinuteText)

        if (perKm == null || abs(perKm - saved.perKmRate) > 0.001) return true
        if (minFare == null || abs(minFare - saved.minimumFare) > 0.001) return true
        val savedMinRate = saved.perMinuteRate ?: 0.0
        if (perMin == null || abs(perMin - savedMinRate) > 0.001) return true
        if (allowFixedRoutes != (saved.allowFixedRoutes == true)) return true
        if (fixedRoutes.size != saved.fixedRoutes.size) return true

        for (i in fixedRoutes.indices) {
            val a = fixedRoutes[i]
            val b = saved.fixedRoutes[i]
            if (a.name.trim() != b.name.trim() ||
                a.originZone.trim() != b.originZone.trim() ||
                a.destinationZone.trim() != b.destinationZone.trim() ||
                abs(a.price - b.price) > 0.001
            ) {
                return true
            }
        }
        return false
    }
}

@Composable
fun DriverPricingScreen(
    onBack: () -> Unit,
    onPricingSaved: (DriverCustomPricingDto) -> Unit,
    onDirtyStateChange: (Boolean) -> Unit
) {
    val scope = rememberCoroutineScope()

    var loading by remember { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var feedbackMessage by remember { mutableStateOf<String?>(null) }
    var feedbackIsError by remember { mutableStateOf(false) }

    var savedPricing by remember { mutableStateOf<DriverCustomPricingDto?>(null) }
    var platformFloor by remember { mutableStateOf(PlatformPricingFloorDto()) }
    var pickupPricing by remember { mutableStateOf<PickupPricingSummaryDto?>(null) }

    var perKmText by remember { mutableStateOf("") }
    var minimumFareText by remember { mutableStateOf("") }
    var perMinuteText by remember { mutableStateOf("") }
    var allowFixedRoutes by remember { mutableStateOf(false) }
    var fixedRoutes by remember { mutableStateOf<List<FixedRoutePricingDto>>(emptyList()) }

    var showValidationErrors by remember { mutableStateOf(false) }
    var showUnsavedDialog by remember { mutableStateOf(false) }
    var editingRoute by remember { mutableStateOf<FixedRoutePricingDto?>(null) }
    var showRouteDialog by remember { mutableStateOf(false) }
    var routePendingRemoval by remember { mutableStateOf<FixedRoutePricingDto?>(null) }

    fun applyLoadedPricing(
        pricing: DriverCustomPricingDto,
        floor: PlatformPricingFloorDto?,
        pickup: PickupPricingSummaryDto?
    ) {
        savedPricing = pricing
        if (floor != null) platformFloor = floor
        pickupPricing = pickup
        perKmText = DriverPricingValidator.formatDecimalPtBr(pricing.perKmRate)
        minimumFareText = DriverPricingValidator.formatDecimalPtBr(pricing.minimumFare)
        perMinuteText = DriverPricingValidator.formatDecimalPtBr(pricing.perMinuteRate ?: 0.0)
        allowFixedRoutes = pricing.allowFixedRoutes == true
        fixedRoutes = pricing.fixedRoutes
        showValidationErrors = false
    }

    fun loadFromBackend() {
        loading = true
        loadError = null
        scope.launch {
            try {
                val res = VaiCarApiClient.service.driverPricing()
                val loadedPricing = res.data?.customPricing
                if (res.success && loadedPricing != null) {
                    applyLoadedPricing(
                        pricing = loadedPricing,
                        floor = res.data.platformFloor,
                        pickup = res.data.pickupPricing
                    )
                } else {
                    loadError = res.error?.message ?: "Não foi possível carregar suas tarifas atuais."
                }
            } catch (ex: Exception) {
                loadError = extractApiError(ex)
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(Unit) {
        loadFromBackend()
    }

    val isDirty = DriverPricingValidator.hasUnsavedChanges(
        saved = savedPricing,
        perKmText = perKmText,
        minimumFareText = minimumFareText,
        perMinuteText = perMinuteText,
        allowFixedRoutes = allowFixedRoutes,
        fixedRoutes = fixedRoutes
    )

    LaunchedEffect(isDirty) {
        onDirtyStateChange(isDirty)
    }

    val validation = DriverPricingValidator.validateForm(
        perKmText = perKmText,
        minimumFareText = minimumFareText,
        perMinuteText = perMinuteText,
        allowFixedRoutes = allowFixedRoutes,
        fixedRoutes = fixedRoutes,
        floor = platformFloor
    )

    fun submitSave() {
        if (saving || loading) return
        showValidationErrors = true
        feedbackMessage = null
        feedbackIsError = false

        val req = validation.request
        if (!validation.isValid || req == null) {
            feedbackIsError = true
            feedbackMessage = validation.perKmError
                ?: validation.minimumFareError
                ?: validation.perMinuteError
                ?: validation.fixedRoutesError
                ?: "Verifique os valores informados antes de salvar."
            return
        }

        saving = true
        scope.launch {
            try {
                val res = VaiCarApiClient.service.updateDriverPricing(req)
                val confirmed = res.data?.customPricing
                if (res.success && confirmed != null) {
                    applyLoadedPricing(
                        pricing = confirmed,
                        floor = res.data.platformFloor,
                        pickup = res.data.pickupPricing
                    )
                    onPricingSaved(confirmed)
                    feedbackIsError = false
                    feedbackMessage = res.data.message ?: "Tarifas personalizadas atualizadas com sucesso!"
                } else {
                    feedbackIsError = true
                    feedbackMessage = res.error?.message ?: "O servidor não confirmou o salvamento das tarifas."
                }
            } catch (ex: Exception) {
                feedbackIsError = true
                feedbackMessage = extractApiError(ex)
            } finally {
                saving = false
            }
        }
    }

    DriverPricingContent(
        loading = loading,
        saving = saving,
        loadError = loadError,
        feedbackMessage = feedbackMessage,
        feedbackIsError = feedbackIsError,
        isDirty = isDirty,
        platformFloor = platformFloor,
        pickupPricing = pickupPricing,
        perKmText = perKmText,
        minimumFareText = minimumFareText,
        perMinuteText = perMinuteText,
        allowFixedRoutes = allowFixedRoutes,
        fixedRoutes = fixedRoutes,
        validation = if (showValidationErrors) validation else null,
        onBackClick = {
            if (isDirty) {
                showUnsavedDialog = true
            } else {
                onBack()
            }
        },
        onRefreshClick = {
            if (!saving) {
                feedbackMessage = null
                loadFromBackend()
            }
        },
        onPerKmChange = {
            perKmText = it
            feedbackMessage = null
        },
        onMinimumFareChange = {
            minimumFareText = it
            feedbackMessage = null
        },
        onPerMinuteChange = {
            perMinuteText = it
            feedbackMessage = null
        },
        onToggleFixedRoutes = { enabled ->
            allowFixedRoutes = enabled
            feedbackMessage = null
        },
        onAddFixedRouteClick = {
            editingRoute = null
            showRouteDialog = true
        },
        onEditFixedRouteClick = { route ->
            editingRoute = route
            showRouteDialog = true
        },
        onRequestRemoveFixedRoute = { route ->
            routePendingRemoval = route
        },
        onSaveClick = { submitSave() }
    )

    if (showUnsavedDialog) {
        AlertDialog(
            onDismissRequest = { showUnsavedDialog = false },
            title = { Text("Alterações não salvas", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
            text = {
                Text(
                    "Você alterou suas tarifas, mas ainda não clicou em Salvar. Deseja descartar as alterações ou continuar editando?",
                    fontSize = 14.sp,
                    color = VaiCarColors.Graphite
                )
            },
            confirmButton = {
                Button(
                    onClick = { showUnsavedDialog = false },
                    colors = ButtonDefaults.buttonColors(containerColor = VaiCarColors.Emerald)
                ) {
                    Text("Continuar editando")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = {
                        showUnsavedDialog = false
                        onDirtyStateChange(false)
                        onBack()
                    }
                ) {
                    Text("Descartar alterações", color = VaiCarColors.Rose)
                }
            }
        )
    }

    val pendingDelete = routePendingRemoval
    if (pendingDelete != null) {
        AlertDialog(
            onDismissRequest = { routePendingRemoval = null },
            title = { Text("Remover rota fixa?", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
            text = {
                Text(
                    "Deseja remover a rota \"${pendingDelete.name}\" (${formatBrl(pendingDelete.price)})? Toque em Salvar tarifas em seguida para confirmar no servidor.",
                    fontSize = 14.sp,
                    color = VaiCarColors.Graphite
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        fixedRoutes = fixedRoutes.filterNot { it.id == pendingDelete.id }
                        routePendingRemoval = null
                        feedbackMessage = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = VaiCarColors.Rose)
                ) {
                    Text("Remover rota")
                }
            },
            dismissButton = {
                TextButton(onClick = { routePendingRemoval = null }) {
                    Text("Cancelar", color = VaiCarColors.Graphite)
                }
            }
        )
    }

    if (showRouteDialog) {
        FixedRouteEditorDialog(
            existingRoute = editingRoute,
            minFloor = platformFloor.minimumFare,
            onDismiss = { showRouteDialog = false },
            onConfirm = { savedRoute ->
                fixedRoutes = if (editingRoute != null) {
                    fixedRoutes.map { if (it.id == editingRoute!!.id) savedRoute else it }
                } else {
                    fixedRoutes + savedRoute
                }
                allowFixedRoutes = true
                showRouteDialog = false
                feedbackMessage = null
            }
        )
    }
}

@Composable
fun DriverPricingContent(
    loading: Boolean,
    saving: Boolean,
    loadError: String?,
    feedbackMessage: String?,
    feedbackIsError: Boolean,
    isDirty: Boolean,
    platformFloor: PlatformPricingFloorDto,
    pickupPricing: PickupPricingSummaryDto?,
    perKmText: String,
    minimumFareText: String,
    perMinuteText: String,
    allowFixedRoutes: Boolean,
    fixedRoutes: List<FixedRoutePricingDto>,
    validation: PricingFormValidation?,
    onBackClick: () -> Unit,
    onRefreshClick: () -> Unit,
    onPerKmChange: (String) -> Unit,
    onMinimumFareChange: (String) -> Unit,
    onPerMinuteChange: (String) -> Unit,
    onToggleFixedRoutes: (Boolean) -> Unit,
    onAddFixedRouteClick: () -> Unit,
    onEditFixedRouteClick: (FixedRoutePricingDto) -> Unit,
    onRequestRemoveFixedRoute: (FixedRoutePricingDto) -> Unit,
    onSaveClick: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VaiCarColors.Background)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Header Row
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBackClick) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Voltar ao Perfil",
                        tint = VaiCarColors.Forest
                    )
                }
                Column {
                    Text(
                        text = "Preços e Tarifas",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Black,
                        color = VaiCarColors.Forest
                    )
                    Text(
                        text = "Defina seus valores para corridas",
                        fontSize = 12.sp,
                        color = VaiCarColors.Muted
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (isDirty) {
                    StatusPill(
                        text = "Não salvo",
                        background = VaiCarColors.AmberSoft,
                        foreground = VaiCarColors.Amber
                    )
                    Spacer(Modifier.width(4.dp))
                }
                IconButton(onClick = onRefreshClick, enabled = !loading && !saving) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Recarregar tarifas",
                        tint = VaiCarColors.Forest
                    )
                }
            }
        }

        if (loading) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = VaiCarColors.White,
                border = BorderStroke(1.dp, VaiCarColors.Border)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    CircularProgressIndicator(color = VaiCarColors.Emerald)
                    Text(
                        "Carregando suas tarifas salvas…",
                        fontSize = 13.sp,
                        color = VaiCarColors.Muted
                    )
                }
            }
            return
        }

        if (loadError != null) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = VaiCarColors.RoseSoft,
                border = BorderStroke(1.dp, VaiCarColors.Rose)
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        "Erro ao carregar tarifas",
                        fontWeight = FontWeight.Bold,
                        color = VaiCarColors.Rose
                    )
                    Text(loadError, fontSize = 13.sp, color = VaiCarColors.Graphite)
                    Button(
                        onClick = onRefreshClick,
                        colors = ButtonDefaults.buttonColors(containerColor = VaiCarColors.Forest)
                    ) {
                        Text("Tentar novamente")
                    }
                }
            }
            return
        }

        if (feedbackMessage != null) {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = if (feedbackIsError) VaiCarColors.RoseSoft else VaiCarColors.EmeraldSoft,
                border = BorderStroke(1.dp, if (feedbackIsError) VaiCarColors.Rose else VaiCarColors.Emerald)
            ) {
                Text(
                    text = feedbackMessage,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (feedbackIsError) VaiCarColors.Rose else VaiCarColors.Forest,
                    modifier = Modifier.padding(12.dp)
                )
            }
        }

        // Platform floor guidance banner
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            color = VaiCarColors.SurfaceVariant,
            border = BorderStroke(1.dp, VaiCarColors.Border)
        ) {
            Row(
                modifier = Modifier.padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.AttachMoney,
                    contentDescription = null,
                    tint = VaiCarColors.EmeraldDark
                )
                Column {
                    Text(
                        "Piso mínimo da plataforma",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = VaiCarColors.Forest
                    )
                    Text(
                        "Tarifa mínima: ${formatBrl(platformFloor.minimumFare)} • Preço por km: ${formatBrl(platformFloor.perKmRate)}/km",
                        fontSize = 12.sp,
                        color = VaiCarColors.Graphite
                    )
                }
            }
        }

        // Main Ride Rates Card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(18.dp),
            color = VaiCarColors.White,
            border = BorderStroke(1.dp, VaiCarColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text(
                    "Tarifas da corrida",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = VaiCarColors.Forest
                )

                // A. Price per km
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedTextField(
                        value = perKmText,
                        onValueChange = onPerKmChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        enabled = !saving,
                        isError = validation?.perKmError != null,
                        shape = RoundedCornerShape(14.dp),
                        label = { Text("Preço por km (R$/km)") },
                        prefix = { Text("R$ ", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
                        suffix = { Text("/km", color = VaiCarColors.Muted) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        supportingText = {
                            Text(
                                text = validation?.perKmError
                                    ?: "Preço por km: valor cobrado por quilômetro percorrido durante a corrida.",
                                color = if (validation?.perKmError != null) VaiCarColors.Rose else VaiCarColors.Muted,
                                fontSize = 11.sp
                            )
                        }
                    )
                }

                // B. Minimum fare
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedTextField(
                        value = minimumFareText,
                        onValueChange = onMinimumFareChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        enabled = !saving,
                        isError = validation?.minimumFareError != null,
                        shape = RoundedCornerShape(14.dp),
                        label = { Text("Tarifa mínima (R$)") },
                        prefix = { Text("R$ ", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        supportingText = {
                            Text(
                                text = validation?.minimumFareError
                                    ?: "Tarifa mínima: valor mínimo de uma corrida.",
                                color = if (validation?.minimumFareError != null) VaiCarColors.Rose else VaiCarColors.Muted,
                                fontSize = 11.sp
                            )
                        }
                    )
                }

                // C. Per-minute rate (optional)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    OutlinedTextField(
                        value = perMinuteText,
                        onValueChange = onPerMinuteChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        enabled = !saving,
                        isError = validation?.perMinuteError != null,
                        shape = RoundedCornerShape(14.dp),
                        label = { Text("Preço por minuto (R$/min) — opcional") },
                        prefix = { Text("R$ ", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
                        suffix = { Text("/min", color = VaiCarColors.Muted) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        supportingText = {
                            Text(
                                text = validation?.perMinuteError
                                    ?: "Preço por minuto: valor adicional por tempo, quando aplicável.",
                                color = if (validation?.perMinuteError != null) VaiCarColors.Rose else VaiCarColors.Muted,
                                fontSize = 11.sp
                            )
                        }
                    )
                }
            }
        }

        // D. Fixed Routes Card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(18.dp),
            color = VaiCarColors.White,
            border = BorderStroke(1.dp, VaiCarColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Route,
                            contentDescription = null,
                            tint = VaiCarColors.EmeraldDark
                        )
                        Column {
                            Text(
                                "Rotas fixas",
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                color = VaiCarColors.Forest
                            )
                            Text(
                                "Rotas fixas: preços definidos para trajetos específicos.",
                                fontSize = 11.sp,
                                color = VaiCarColors.Muted
                            )
                        }
                    }
                    Switch(
                        checked = allowFixedRoutes,
                        enabled = !saving,
                        onCheckedChange = onToggleFixedRoutes,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = VaiCarColors.White,
                            checkedTrackColor = VaiCarColors.Emerald
                        )
                    )
                }

                if (validation?.fixedRoutesError != null) {
                    Text(
                        validation.fixedRoutesError,
                        fontSize = 12.sp,
                        color = VaiCarColors.Rose,
                        fontWeight = FontWeight.Medium
                    )
                }

                if (fixedRoutes.isEmpty()) {
                    Text(
                        "Nenhuma rota fixa cadastrada. Adicione trajetos frequentes (ex.: Centro → Maresias) se desejar cobrar um valor fechado.",
                        fontSize = 12.sp,
                        color = VaiCarColors.Muted
                    )
                } else {
                    HorizontalDivider(color = VaiCarColors.SurfaceVariant)
                    fixedRoutes.forEach { route ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = VaiCarColors.Background,
                            border = BorderStroke(1.dp, VaiCarColors.Border)
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = route.name.ifBlank { "${route.originZone} → ${route.destinationZone}" },
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 13.sp,
                                        color = VaiCarColors.Forest
                                    )
                                    if (route.originZone.isNotBlank() && route.destinationZone.isNotBlank()) {
                                        Text(
                                            text = "Origem: ${route.originZone} • Destino: ${route.destinationZone}",
                                            fontSize = 11.sp,
                                            color = VaiCarColors.Muted
                                        )
                                    }
                                    Text(
                                        text = formatBrl(route.price),
                                        fontWeight = FontWeight.Black,
                                        fontSize = 14.sp,
                                        color = VaiCarColors.EmeraldDark
                                    )
                                }
                                Row {
                                    IconButton(
                                        onClick = { onEditFixedRouteClick(route) },
                                        enabled = !saving
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.Edit,
                                            contentDescription = "Editar rota fixa",
                                            tint = VaiCarColors.Forest
                                        )
                                    }
                                    IconButton(
                                        onClick = { onRequestRemoveFixedRoute(route) },
                                        enabled = !saving
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.Delete,
                                            contentDescription = "Remover rota fixa",
                                            tint = VaiCarColors.Rose
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                OutlinedButton(
                    onClick = onAddFixedRouteClick,
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, VaiCarColors.Emerald)
                ) {
                    Icon(
                        imageVector = Icons.Default.Add,
                        contentDescription = null,
                        tint = VaiCarColors.EmeraldDark,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "Adicionar rota fixa",
                        color = VaiCarColors.Forest,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }

        // Separate pickup / displacement fee info note (clarity against double counting)
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            color = VaiCarColors.EmeraldSoft,
            border = BorderStroke(1.dp, VaiCarColors.Border)
        ) {
            Row(
                modifier = Modifier.padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.Top
            ) {
                Icon(
                    imageVector = Icons.Default.Info,
                    contentDescription = null,
                    tint = VaiCarColors.EmeraldDark,
                    modifier = Modifier.size(18.dp)
                )
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        "Taxa de deslocamento até o embarque",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = VaiCarColors.Forest
                    )
                    val pickupNote = if (pickupPricing != null && pickupPricing.pickupFeeEnabled &&
                        (pickupPricing.pickupBaseFee > 0.0 || pickupPricing.pickupPerKmRate > 0.0 || pickupPricing.pickupPerMinuteRate > 0.0)
                    ) {
                        "Calculada separadamente pela plataforma (${formatBrl(pickupPricing.pickupPerKmRate)}/km) e repassada 100% ao motorista, sem comissão e sem alterar seu preço por km da corrida."
                    } else {
                        "Calculada separadamente pela plataforma com base no trajeto até o embarque e repassada 100% ao motorista, sem alterar seu preço por km da corrida."
                    }
                    Text(pickupNote, fontSize = 11.sp, color = VaiCarColors.Graphite)
                }
            }
        }

        // Explicit Save Button
        Button(
            onClick = onSaveClick,
            enabled = !saving && !loading,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            shape = RoundedCornerShape(14.dp),
            contentPadding = PaddingValues(vertical = 12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = VaiCarColors.Emerald)
        ) {
            if (saving) {
                CircularProgressIndicator(
                    color = VaiCarColors.White,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(Modifier.width(10.dp))
                Text("Salvando tarifas…", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            } else {
                Text("Salvar tarifas", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
        }

        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun FixedRouteEditorDialog(
    existingRoute: FixedRoutePricingDto?,
    minFloor: Double,
    onDismiss: () -> Unit,
    onConfirm: (FixedRoutePricingDto) -> Unit
) {
    var origin by remember(existingRoute?.id) { mutableStateOf(existingRoute?.originZone.orEmpty()) }
    var destination by remember(existingRoute?.id) { mutableStateOf(existingRoute?.destinationZone.orEmpty()) }
    var priceText by remember(existingRoute?.id) {
        mutableStateOf(
            existingRoute?.let { DriverPricingValidator.formatDecimalPtBr(it.price) }.orEmpty()
        )
    }
    var attempted by remember { mutableStateOf(false) }

    val check = DriverPricingValidator.validateFixedRouteDraft(
        existingId = existingRoute?.id,
        origin = origin,
        destination = destination,
        priceText = priceText,
        minFloor = minFloor
    )

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                if (existingRoute == null) "Nova rota fixa" else "Editar rota fixa",
                fontWeight = FontWeight.Bold,
                color = VaiCarColors.Forest
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = origin,
                    onValueChange = { origin = it },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    isError = attempted && check.originError != null,
                    label = { Text("Origem (ex.: Centro)") },
                    supportingText = if (attempted && check.originError != null) {
                        { Text(check.originError, color = VaiCarColors.Rose, fontSize = 11.sp) }
                    } else null
                )
                OutlinedTextField(
                    value = destination,
                    onValueChange = { destination = it },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    isError = attempted && check.destinationError != null,
                    label = { Text("Destino (ex.: Maresias)") },
                    supportingText = if (attempted && check.destinationError != null) {
                        { Text(check.destinationError, color = VaiCarColors.Rose, fontSize = 11.sp) }
                    } else null
                )
                OutlinedTextField(
                    value = priceText,
                    onValueChange = { priceText = it },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    isError = attempted && check.priceError != null,
                    label = { Text("Preço fixo (R$)") },
                    prefix = { Text("R$ ", fontWeight = FontWeight.Bold, color = VaiCarColors.Forest) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    supportingText = {
                        Text(
                            text = if (attempted && check.priceError != null) {
                                check.priceError
                            } else {
                                "Mínimo permitido: ${formatBrl(minFloor)}"
                            },
                            color = if (attempted && check.priceError != null) VaiCarColors.Rose else VaiCarColors.Muted,
                            fontSize = 11.sp
                        )
                    }
                )
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    attempted = true
                    if (check.isValid && check.route != null) {
                        onConfirm(check.route)
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = VaiCarColors.Emerald)
            ) {
                Text("Salvar rota")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancelar", color = VaiCarColors.Graphite)
            }
        }
    )
}

@Preview(showBackground = true, widthDp = 390, heightDp = 960)
@Composable
fun DriverPricingScreenPreview() {
    VaiCarTheme {
        DriverPricingContent(
            loading = false,
            saving = false,
            loadError = null,
            feedbackMessage = null,
            feedbackIsError = false,
            isDirty = false,
            platformFloor = PlatformPricingFloorDto(minimumFare = 10.0, perKmRate = 1.0, perMinuteRate = 0.0),
            pickupPricing = PickupPricingSummaryDto(pickupFeeEnabled = true, pickupPerKmRate = 1.25),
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
                ),
                FixedRoutePricingDto(
                    id = "fr-2",
                    name = "Centro → Boiçucanga",
                    originZone = "Centro",
                    destinationZone = "Boiçucanga",
                    price = 95.0
                )
            ),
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
}

@Preview(showBackground = true, widthDp = 390, heightDp = 960)
@Composable
fun DriverPricingSavedPreview() {
    VaiCarTheme {
        DriverPricingContent(
            loading = false,
            saving = false,
            loadError = null,
            feedbackMessage = "Tarifas personalizadas atualizadas com sucesso!",
            feedbackIsError = false,
            isDirty = false,
            platformFloor = PlatformPricingFloorDto(minimumFare = 10.0, perKmRate = 1.0, perMinuteRate = 0.0),
            pickupPricing = PickupPricingSummaryDto(),
            perKmText = "4,00",
            minimumFareText = "20,00",
            perMinuteText = "0,50",
            allowFixedRoutes = true,
            fixedRoutes = listOf(
                FixedRoutePricingDto(
                    id = "fr-1",
                    name = "Centro → Maresias",
                    originZone = "Centro",
                    destinationZone = "Maresias",
                    price = 90.0
                )
            ),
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
}

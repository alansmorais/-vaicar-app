package app.vaicar.ui.components

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vaicar.BuildConfig
import app.vaicar.data.CheckAccountRequest
import app.vaicar.data.DriverProfileDto
import app.vaicar.data.ForgotPasswordRequest
import app.vaicar.data.LoginRequest
import app.vaicar.data.MigrateAccountRequest
import app.vaicar.data.PassengerProfileDto
import app.vaicar.data.ProfilePayload
import app.vaicar.data.RequestPinRequest
import app.vaicar.data.ResetPasswordRequest
import app.vaicar.data.RolePinAuthRequest
import app.vaicar.data.UserPayload
import app.vaicar.data.VaiCarApiClient
import app.vaicar.data.VaiCarSession
import app.vaicar.ui.theme.VaiCarColors
import com.google.gson.JsonParser
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.time.Instant
import java.util.Locale
import kotlin.math.max

fun formatBrl(amount: Double): String =
    String.format(Locale("pt", "BR"), "R$ %.2f", amount)

fun extractApiError(error: Throwable): String {
    if (error is HttpException) {
        val raw = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
        if (!raw.isNullOrBlank()) {
            val parsed = runCatching {
                val obj = JsonParser.parseString(raw).asJsonObject
                obj.getAsJsonObject("error")?.get("message")?.asString
                    ?: obj.get("message")?.asString
            }.getOrNull()
            if (!parsed.isNullOrBlank()) return parsed
        }
        return when (error.code()) {
            401 -> "Sessão expirada ou credenciais incorretas."
            403 -> "Acesso não autorizado para este perfil."
            404 -> "Recurso não encontrado."
            429 -> "Muitas tentativas. Aguarde alguns segundos."
            else -> "Erro do servidor (${error.code()})."
        }
    }
    return error.message?.takeIf { it.isNotBlank() } ?: "Falha de conexão. Verifique sua internet."
}

fun rideStatusLabel(status: String): String = when (status) {
    "REQUESTED", "OFFERING" -> "Procurando motorista"
    "ACCEPTED", "DRIVER_ARRIVING" -> "Motorista a caminho"
    "ARRIVED" -> "Motorista no local"
    "IN_PROGRESS" -> "Em viagem"
    "COMPLETED" -> "Finalizada"
    "CANCELLED_BY_PASSENGER" -> "Cancelada pelo passageiro"
    "CANCELLED_BY_DRIVER" -> "Cancelada pelo motorista"
    "NO_DRIVER_AVAILABLE" -> "Sem motorista disponível"
    else -> status
}

fun rideStatusColors(status: String): Pair<Color, Color> = when (status) {
    "REQUESTED", "OFFERING" -> VaiCarColors.AmberSoft to VaiCarColors.Amber
    "ACCEPTED", "DRIVER_ARRIVING" -> VaiCarColors.RouteCyanSoft to VaiCarColors.RouteCyan
    "ARRIVED", "IN_PROGRESS", "COMPLETED" -> VaiCarColors.EmeraldSoft to VaiCarColors.EmeraldDark
    else -> VaiCarColors.RoseSoft to VaiCarColors.Rose
}

fun computeWaitingRemainingSec(waitingTimerStartedAt: String?, arrivedAt: String?, nowMs: Long = System.currentTimeMillis()): Int {
    val iso = waitingTimerStartedAt ?: arrivedAt ?: return 240
    val startMs = runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull() ?: return 240
    val elapsedSec = ((nowMs - startMs) / 1000L).toInt().coerceAtLeast(0)
    return max(0, 240 - elapsedSec)
}

fun formatCountdown(seconds: Int): String {
    val mins = seconds / 60
    val secs = seconds % 60
    return String.format(Locale.US, "%02d:%02d", mins, secs)
}

fun openPortalUrl(context: Context, path: String) {
    val base = BuildConfig.API_BASE_URL.trimEnd('/')
    val uri = Uri.parse("$base/${path.trimStart('/')}")
    runCatching {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

@Composable
fun StatusPill(text: String, background: Color, foreground: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(999.dp),
        color = background
    ) {
        Text(
            text = text,
            color = foreground,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
        )
    }
}

@Composable
fun StarRatingRow(
    rating: Int,
    onRatingSelected: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (star in 1..5) {
            Icon(
                imageVector = if (star <= rating) Icons.Filled.Star else Icons.Outlined.StarBorder,
                contentDescription = "$star estrelas",
                tint = if (star <= rating) VaiCarColors.Amber else VaiCarColors.Muted,
                modifier = Modifier
                    .size(34.dp)
                    .clickable { onRatingSelected(star) }
            )
        }
    }
}

private suspend fun resolveAuthenticatedSession(
    context: Context,
    appRole: String,
    token: String,
    fallbackEmail: String?,
    fallbackName: String?,
    fallbackUser: UserPayload? = null,
    fallbackPassenger: PassengerProfileDto? = null,
    fallbackDriver: DriverProfileDto? = null,
    fallbackIsAdmin: Boolean = false
): ProfilePayload {
    VaiCarSession.save(
        context = context,
        token = token,
        email = fallbackEmail,
        displayName = fallbackName,
        role = fallbackUser?.role ?: appRole
    )
    val meData = runCatching { VaiCarApiClient.service.me().data }.getOrNull()
    val resolvedPassenger = meData?.passenger ?: fallbackPassenger
    val resolvedDriver = meData?.driver ?: fallbackDriver
    val resolvedUser = meData?.user ?: fallbackUser ?: UserPayload(
        uid = resolvedDriver?.uid ?: resolvedPassenger?.uid,
        email = resolvedDriver?.email ?: resolvedPassenger?.email ?: fallbackEmail,
        displayName = resolvedDriver?.name ?: resolvedPassenger?.name ?: fallbackName,
        role = if (resolvedDriver != null) "driver" else "passenger",
        isDriver = resolvedDriver != null,
        isPassenger = resolvedPassenger != null
    )
    return ProfilePayload(
        user = resolvedUser,
        passenger = resolvedPassenger,
        driver = resolvedDriver,
        isAdmin = meData?.isAdmin ?: fallbackIsAdmin
    )
}

@Composable
fun VaiCarAuthCard(
    appTitle: String,
    subtitle: String,
    registerPath: String,
    registerButtonLabel: String,
    accentColor: Color,
    appRole: String = "passenger",
    onAuthenticated: (ProfilePayload) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var authMode by rememberSaveable { mutableStateOf("login") } // "login" | "pin" | "migrate" | "forgot"
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var pinIdentifier by rememberSaveable { mutableStateOf("") }
    var pinSent by rememberSaveable { mutableStateOf(false) }
    var pin by rememberSaveable { mutableStateOf("") }
    var newPassword by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Brand Header
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(
                shape = CircleShape,
                color = accentColor,
                modifier = Modifier.size(48.dp)
            ) {
                Column(
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("V", color = VaiCarColors.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
                }
            }
            Spacer(Modifier.width(12.dp))
            Column {
                Text(appTitle, fontSize = 22.sp, fontWeight = FontWeight.Black, color = VaiCarColors.Forest)
                Text(subtitle, fontSize = 12.sp, color = VaiCarColors.Muted)
            }
        }

        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(20.dp),
            color = VaiCarColors.White,
            shadowElevation = 4.dp,
            border = BorderStroke(1.dp, VaiCarColors.Border)
        ) {
            Column(
                modifier = Modifier.padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                if (authMode == "login" || authMode == "pin") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (authMode == "login") {
                            Button(
                                onClick = {},
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text("E-mail e Senha", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                            OutlinedButton(
                                onClick = {
                                    authMode = "pin"
                                    pinSent = false
                                    pin = ""
                                    if (pinIdentifier.isBlank() && email.isNotBlank()) pinIdentifier = email
                                    feedback = null
                                    isError = false
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, VaiCarColors.Border)
                            ) {
                                Text("Entrar com PIN", fontSize = 12.sp, color = VaiCarColors.Forest)
                            }
                        } else {
                            OutlinedButton(
                                onClick = {
                                    authMode = "login"
                                    pinSent = false
                                    pin = ""
                                    feedback = null
                                    isError = false
                                },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, VaiCarColors.Border)
                            ) {
                                Text("E-mail e Senha", fontSize = 12.sp, color = VaiCarColors.Forest)
                            }
                            Button(
                                onClick = {},
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text("Entrar com PIN", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }

                when (authMode) {
                    "login" -> {
                        Text("Entrar na sua conta", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = VaiCarColors.Forest)
                        OutlinedTextField(
                            value = email,
                            onValueChange = { email = it; feedback = null },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp),
                            label = { Text("E-mail") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email)
                        )
                        OutlinedTextField(
                            value = password,
                            onValueChange = { password = it; feedback = null },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp),
                            label = { Text("Senha") },
                            visualTransformation = PasswordVisualTransformation()
                        )

                        if (feedback != null) {
                            Text(
                                text = feedback!!,
                                color = if (isError) VaiCarColors.Rose else VaiCarColors.EmeraldDark,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }

                        Button(
                            enabled = !busy && email.isNotBlank() && password.length >= 4,
                            onClick = {
                                busy = true
                                feedback = null
                                isError = false
                                val normalizedEmail = email.trim().lowercase()
                                scope.launch {
                                    try {
                                        val loginRes = VaiCarApiClient.service.login(
                                            LoginRequest(normalizedEmail, password)
                                        )
                                        if (!loginRes.success || loginRes.token.isNullOrBlank()) {
                                            val check = runCatching {
                                                VaiCarApiClient.service.checkAccount(CheckAccountRequest(normalizedEmail))
                                            }.getOrNull()?.data
                                            if (check?.needsMigration == true) {
                                                authMode = "migrate"
                                                pinSent = false
                                                pin = ""
                                                if (password.length >= 6) newPassword = password
                                                isError = false
                                                feedback = "Cadastro antigo identificado para ${check.name ?: "sua conta"}! Envie o PIN por e-mail para ativar sua senha."
                                            } else {
                                                isError = true
                                                feedback = loginRes.error?.message ?: loginRes.message ?: "Credenciais inválidas."
                                            }
                                        } else {
                                            onAuthenticated(
                                                resolveAuthenticatedSession(
                                                    context = context,
                                                    appRole = appRole,
                                                    token = loginRes.token,
                                                    fallbackEmail = loginRes.user?.email ?: normalizedEmail,
                                                    fallbackName = loginRes.user?.displayName ?: loginRes.driver?.name ?: loginRes.passenger?.name,
                                                    fallbackUser = loginRes.user,
                                                    fallbackPassenger = loginRes.passenger,
                                                    fallbackDriver = loginRes.driver,
                                                    fallbackIsAdmin = loginRes.isAdmin
                                                )
                                            )
                                        }
                                    } catch (ex: Exception) {
                                        val check = runCatching {
                                            VaiCarApiClient.service.checkAccount(CheckAccountRequest(normalizedEmail))
                                        }.getOrNull()?.data
                                        if (check?.needsMigration == true) {
                                            authMode = "migrate"
                                            pinSent = false
                                            pin = ""
                                            if (password.length >= 6) newPassword = password
                                            isError = false
                                            feedback = "Cadastro antigo identificado para ${check.name ?: "sua conta"}! Envie o PIN por e-mail para ativar sua senha."
                                        } else {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        }
                                    } finally {
                                        busy = false
                                    }
                                }
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(50.dp),
                            shape = RoundedCornerShape(14.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                        ) {
                            Text(if (busy) "Autenticando…" else "Entrar", fontWeight = FontWeight.Bold)
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            TextButton(onClick = { authMode = "forgot"; pinSent = false; pin = ""; feedback = null; isError = false }) {
                                Text("Esqueci minha senha", color = VaiCarColors.Forest, fontSize = 12.sp)
                            }
                            TextButton(onClick = {
                                authMode = "pin"
                                pinSent = false
                                pin = ""
                                if (email.isNotBlank()) pinIdentifier = email
                                feedback = null
                                isError = false
                            }) {
                                Text("Cadastro antigo? Usar PIN", color = VaiCarColors.EmeraldDark, fontSize = 12.sp)
                            }
                        }

                        OutlinedButton(
                            onClick = { openPortalUrl(context, registerPath) },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, VaiCarColors.Emerald)
                        ) {
                            Text(registerButtonLabel, color = VaiCarColors.Forest, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    "pin" -> {
                        Text("Acesso por PIN (Cadastro antigo)", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = VaiCarColors.Forest)
                        Text(
                            "Informe seu e-mail ou WhatsApp cadastrado para receber um código PIN de 6 dígitos por e-mail e acessar sua conta existente.",
                            fontSize = 12.sp,
                            color = VaiCarColors.Muted
                        )
                        OutlinedTextField(
                            value = pinIdentifier,
                            onValueChange = { pinIdentifier = it; feedback = null },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            enabled = !pinSent,
                            shape = RoundedCornerShape(14.dp),
                            label = { Text("E-mail ou WhatsApp cadastrado") }
                        )

                        if (pinSent) {
                            OutlinedTextField(
                                value = pin,
                                onValueChange = { pin = it.filter { ch -> ch.isDigit() }.take(6) },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                label = { Text("Código PIN (6 dígitos)") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                        }

                        if (feedback != null) {
                            Text(
                                text = feedback!!,
                                color = if (isError) VaiCarColors.Rose else VaiCarColors.EmeraldDark,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }

                        if (!pinSent) {
                            Button(
                                enabled = !busy && pinIdentifier.trim().length >= 5,
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    val trimmed = pinIdentifier.trim()
                                    val req = if (trimmed.contains("@")) {
                                        RolePinAuthRequest(email = trimmed.lowercase())
                                    } else {
                                        RolePinAuthRequest(phone = trimmed)
                                    }
                                    scope.launch {
                                        try {
                                            val res = if (appRole == "driver") {
                                                VaiCarApiClient.service.driverAuth(req)
                                            } else {
                                                VaiCarApiClient.service.passengerAuth(req)
                                            }
                                            if (res.success) {
                                                pinSent = true
                                                isError = false
                                                feedback = res.message ?: "Código PIN enviado para o e-mail cadastrado."
                                            } else {
                                                isError = true
                                                feedback = res.error?.message ?: res.message ?: "Não foi possível enviar o PIN."
                                            }
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Enviando PIN…" else "Enviar código PIN", fontWeight = FontWeight.Bold)
                            }
                        } else {
                            Button(
                                enabled = !busy && pin.length == 6,
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    val trimmed = pinIdentifier.trim()
                                    val req = if (trimmed.contains("@")) {
                                        RolePinAuthRequest(email = trimmed.lowercase(), verificationCode = pin)
                                    } else {
                                        RolePinAuthRequest(phone = trimmed, verificationCode = pin)
                                    }
                                    scope.launch {
                                        try {
                                            val res = if (appRole == "driver") {
                                                VaiCarApiClient.service.driverAuth(req)
                                            } else {
                                                VaiCarApiClient.service.passengerAuth(req)
                                            }
                                            if (!res.success || res.token.isNullOrBlank()) {
                                                isError = true
                                                feedback = res.error?.message ?: res.message ?: "PIN incorreto ou expirado."
                                            } else {
                                                onAuthenticated(
                                                    resolveAuthenticatedSession(
                                                        context = context,
                                                        appRole = appRole,
                                                        token = res.token,
                                                        fallbackEmail = res.driver?.email ?: res.passenger?.email ?: trimmed.takeIf { it.contains("@") },
                                                        fallbackName = res.driver?.name ?: res.passenger?.name,
                                                        fallbackPassenger = res.passenger,
                                                        fallbackDriver = res.driver
                                                    )
                                                )
                                            }
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Validando PIN…" else "Validar PIN e Entrar", fontWeight = FontWeight.Bold)
                            }

                            TextButton(onClick = { pinSent = false; pin = ""; feedback = null; isError = false }) {
                                Text("Alterar e-mail/WhatsApp ou reenviar", color = VaiCarColors.Muted)
                            }
                        }
                    }

                    "migrate" -> {
                        Text("Ativar conta existente", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = VaiCarColors.Forest)
                        Text(
                            "Confirmando seu e-mail (${email.trim().lowercase()}) via PIN, seu histórico e cadastro antigo serão mantidos com uma senha fixa.",
                            fontSize = 12.sp,
                            color = VaiCarColors.Muted
                        )

                        if (pinSent) {
                            OutlinedTextField(
                                value = pin,
                                onValueChange = { pin = it.filter { ch -> ch.isDigit() }.take(6) },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                label = { Text("Código PIN (6 dígitos)") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            OutlinedTextField(
                                value = newPassword,
                                onValueChange = { newPassword = it },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                label = { Text("Defina sua senha (mín. 6 caracteres)") },
                                visualTransformation = PasswordVisualTransformation()
                            )
                        }

                        if (feedback != null) {
                            Text(
                                text = feedback!!,
                                color = if (isError) VaiCarColors.Rose else VaiCarColors.EmeraldDark,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }

                        if (!pinSent) {
                            Button(
                                enabled = !busy && email.contains("@"),
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    scope.launch {
                                        try {
                                            val res = VaiCarApiClient.service.requestPin(
                                                RequestPinRequest(email.trim().lowercase(), appRole)
                                            )
                                            pinSent = true
                                            isError = false
                                            feedback = res.data?.message ?: "Código PIN de 6 dígitos enviado para seu e-mail."
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Enviando PIN…" else "Enviar PIN por e-mail", fontWeight = FontWeight.Bold)
                            }
                        } else {
                            Button(
                                enabled = !busy && pin.length == 6 && newPassword.length >= 6,
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    val normalizedEmail = email.trim().lowercase()
                                    scope.launch {
                                        try {
                                            val migRes = VaiCarApiClient.service.migrateAccount(
                                                MigrateAccountRequest(normalizedEmail, pin, newPassword)
                                            )
                                            if (!migRes.success) {
                                                isError = true
                                                feedback = migRes.error?.message ?: migRes.message ?: "Falha ao ativar conta."
                                            } else {
                                                val loginRes = VaiCarApiClient.service.login(
                                                    LoginRequest(normalizedEmail, newPassword)
                                                )
                                                if (loginRes.success && !loginRes.token.isNullOrBlank()) {
                                                    onAuthenticated(
                                                        resolveAuthenticatedSession(
                                                            context = context,
                                                            appRole = appRole,
                                                            token = loginRes.token,
                                                            fallbackEmail = loginRes.user?.email ?: normalizedEmail,
                                                            fallbackName = loginRes.user?.displayName ?: loginRes.driver?.name ?: loginRes.passenger?.name,
                                                            fallbackUser = loginRes.user,
                                                            fallbackPassenger = loginRes.passenger,
                                                            fallbackDriver = loginRes.driver,
                                                            fallbackIsAdmin = loginRes.isAdmin
                                                        )
                                                    )
                                                } else {
                                                    authMode = "login"
                                                    pinSent = false
                                                    password = newPassword
                                                    isError = false
                                                    feedback = "Conta ativada! Toque em Entrar para continuar."
                                                }
                                            }
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Ativando conta…" else "Ativar conta e Entrar", fontWeight = FontWeight.Bold)
                            }
                        }

                        TextButton(onClick = { authMode = "login"; pinSent = false; pin = ""; feedback = null; isError = false }) {
                            Text("Voltar para o login", color = VaiCarColors.Muted)
                        }
                    }

                    else -> {
                        Text("Recuperar senha", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = VaiCarColors.Forest)
                        OutlinedTextField(
                            value = email,
                            onValueChange = { email = it },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp),
                            label = { Text("E-mail cadastrado") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email)
                        )

                        if (pinSent) {
                            OutlinedTextField(
                                value = pin,
                                onValueChange = { pin = it.filter { ch -> ch.isDigit() }.take(6) },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                label = { Text("Código PIN (6 dígitos)") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            OutlinedTextField(
                                value = newPassword,
                                onValueChange = { newPassword = it },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                label = { Text("Nova senha (mín. 6 caracteres)") },
                                visualTransformation = PasswordVisualTransformation()
                            )
                        }

                        if (feedback != null) {
                            Text(
                                text = feedback!!,
                                color = if (isError) VaiCarColors.Rose else VaiCarColors.EmeraldDark,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }

                        if (!pinSent) {
                            Button(
                                enabled = !busy && email.contains("@"),
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    scope.launch {
                                        try {
                                            VaiCarApiClient.service.forgotPassword(ForgotPasswordRequest(email.trim().lowercase()))
                                            pinSent = true
                                            feedback = "Se o e-mail estiver cadastrado, enviamos um PIN de 6 dígitos."
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Enviando…" else "Enviar código PIN")
                            }
                        } else {
                            Button(
                                enabled = !busy && pin.length == 6 && newPassword.length >= 6,
                                onClick = {
                                    busy = true
                                    feedback = null
                                    isError = false
                                    val normalizedEmail = email.trim().lowercase()
                                    scope.launch {
                                        try {
                                            val res = VaiCarApiClient.service.resetPassword(
                                                ResetPasswordRequest(normalizedEmail, pin, newPassword)
                                            )
                                            if (res.success) {
                                                val loginRes = runCatching {
                                                    VaiCarApiClient.service.login(LoginRequest(normalizedEmail, newPassword))
                                                }.getOrNull()
                                                if (loginRes != null && loginRes.success && !loginRes.token.isNullOrBlank()) {
                                                    onAuthenticated(
                                                        resolveAuthenticatedSession(
                                                            context = context,
                                                            appRole = appRole,
                                                            token = loginRes.token,
                                                            fallbackEmail = loginRes.user?.email ?: normalizedEmail,
                                                            fallbackName = loginRes.user?.displayName ?: loginRes.driver?.name ?: loginRes.passenger?.name,
                                                            fallbackUser = loginRes.user,
                                                            fallbackPassenger = loginRes.passenger,
                                                            fallbackDriver = loginRes.driver,
                                                            fallbackIsAdmin = loginRes.isAdmin
                                                        )
                                                    )
                                                } else if (!res.token.isNullOrBlank()) {
                                                    onAuthenticated(
                                                        resolveAuthenticatedSession(
                                                            context = context,
                                                            appRole = appRole,
                                                            token = res.token,
                                                            fallbackEmail = normalizedEmail,
                                                            fallbackName = null
                                                        )
                                                    )
                                                } else {
                                                    authMode = "login"
                                                    pinSent = false
                                                    password = newPassword
                                                    feedback = "Senha redefinida! Faça login agora."
                                                    isError = false
                                                }
                                            } else {
                                                isError = true
                                                feedback = res.message ?: "Não foi possível redefinir a senha."
                                            }
                                        } catch (ex: Exception) {
                                            isError = true
                                            feedback = extractApiError(ex)
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                                shape = RoundedCornerShape(14.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = accentColor)
                            ) {
                                Text(if (busy) "Salvando…" else "Redefinir senha e Entrar")
                            }
                        }

                        TextButton(onClick = { authMode = "login"; pinSent = false; feedback = null; isError = false }) {
                            Text("Voltar para o login", color = VaiCarColors.Muted)
                        }
                    }
                }
            }
        }
        Text(
            text = "São Sebastião • Litoral Norte de São Paulo • Backend unificado VaiCar",
            fontSize = 11.sp,
            color = VaiCarColors.Muted
        )
    }
}

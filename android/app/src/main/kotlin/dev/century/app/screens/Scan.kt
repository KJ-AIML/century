package dev.century.app.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.util.Size
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size as Area
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import dev.century.app.BuildConfig
import dev.century.app.ui.*
import dev.century.core.PhoneCode
import dev.century.core.phoneCode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.util.concurrent.Executors

/** Reads the QR code of Settings > Relays > Add phone. What the camera sees stays in memory and is not kept. */
@Composable fun Scan(back: () -> Unit, found: (PhoneCode) -> Unit) {
    val context = LocalContext.current
    fun may() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var allowed by remember { mutableStateOf(may()) }
    var asked by remember { mutableStateOf(false) }
    var broken by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed = it; asked = true }
    LaunchedEffect(Unit) { if (!allowed) ask.launch(Manifest.permission.CAMERA) }
    // The owner can come back from Android's settings.
    LifecycleResumeEffect(Unit) { if (may()) allowed = true; onPauseOrDispose {} }
    Column(Modifier.fillMaxSize().background(c.bgCanvas)) {
        Top(tr("Scan QR from computer", "สแกน QR จากคอม"), back = back)
        when {
            broken -> NoCamera(tr("The camera did not start", "เปิดกล้องไม่ได้"), tr("Close other apps that use it and try again, or type the address and password.", "ปิดแอปอื่นที่ใช้กล้องอยู่แล้วลองใหม่ หรือกรอกที่อยู่และรหัสเอง"), tr("Try again", "ลองอีกครั้ง"), back) { broken = false }
            allowed -> Finder(Modifier.weight(1f), back, { broken = true }, found)
            asked -> NoCamera(tr("The camera is not allowed", "ยังใช้กล้องไม่ได้"), tr("Century uses the camera only to read the QR code. Allow it in Android's settings, or type the address and password.", "Century ใช้กล้องเพื่ออ่าน QR เท่านั้น เปิดสิทธิ์กล้องในการตั้งค่าของ Android หรือกรอกที่อยู่และรหัสเอง"), tr("Open settings", "เปิดการตั้งค่า"), back) {
                context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
            }
        }
    }
}

@Composable private fun ColumnScope.NoCamera(title: String, text: String, act: String, back: () -> Unit, go: () -> Unit) {
    Column(Modifier.weight(1f).fillMaxWidth().padding(24.dp), Arrangement.Center) {
        Ico("camera", 32.dp, c.fgMuted); Spacer(Modifier.height(16.dp))
        Txt(title, Type.big); Txt(text, color = c.fgSoft, modifier = Modifier.padding(top = 6.dp))
    }
    Column(Modifier.navigationBarsPadding().padding(24.dp, 12.dp), Arrangement.spacedBy(4.dp)) {
        Btn(act, Modifier.fillMaxWidth(), Look.Primary, onClick = go)
        Btn(tr("Type it instead", "กรอกเองแทน"), Modifier.fillMaxWidth(), Look.Ghost, onClick = back)
    }
}

@Composable private fun Finder(modifier: Modifier, back: () -> Unit, broken: () -> Unit, found: (PhoneCode) -> Unit) {
    val context = LocalContext.current; val owner = LocalLifecycleOwner.current
    val done by rememberUpdatedState(found); val fail by rememberUpdatedState(broken)
    // Another code in front of the camera: said for a moment, then it looks again.
    var other by remember { mutableIntStateOf(0) }
    LaunchedEffect(other) { if (other > 0) { delay(3_000); other = 0 } }
    val view = remember { PreviewView(context).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    // The screen holds still while the phone is pointed at the computer.
    val window = LocalActivity.current?.window
    DisposableEffect(window) { window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } }
    LaunchedEffect(owner) {
        val work = Executors.newSingleThreadExecutor()
        var camera: ProcessCameraProvider? = null
        var over = false
        try {
            camera = ProcessCameraProvider.awaitInstance(context)
            val sharp = ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()
            val look = ImageAnalysis.Builder().setResolutionSelector(sharp).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            look.setAnalyzer(work) { image ->
                val text = image.use(::read) ?: return@setAnalyzer
                val code = phoneCode(text, BuildConfig.DEBUG)
                ContextCompat.getMainExecutor(context).execute { if (!over) { if (code != null) { over = true; done(code) } else other++ } }
            }
            val back = if (camera.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
            camera.bindToLifecycle(owner, back, Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }, look)
            kotlinx.coroutines.awaitCancellation()
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { fail() }
        finally { over = true; camera?.unbindAll(); work.shutdown() }
    }
    Box(modifier.fillMaxWidth().background(Color(0xFF111113))) {
        AndroidView({ view }, Modifier.fillMaxSize())
        Canvas(Modifier.fillMaxSize()) {
            val side = minOf(272.dp.toPx(), size.minDimension - 48.dp.toPx()); val r = Rect(Offset((size.width - side) / 2, (size.height - side) / 2 - 24.dp.toPx()), Area(side, side)); val n = 36.dp.toPx()
            val path = Path().apply {
                moveTo(r.left, r.top + n); lineTo(r.left, r.top); lineTo(r.left + n, r.top); moveTo(r.right - n, r.top); lineTo(r.right, r.top); lineTo(r.right, r.top + n)
                moveTo(r.right, r.bottom - n); lineTo(r.right, r.bottom); lineTo(r.right - n, r.bottom); moveTo(r.left + n, r.bottom); lineTo(r.left, r.bottom); lineTo(r.left, r.bottom - n)
            }
            drawPath(path, Color.White, style = Stroke(3.dp.toPx(), cap = StrokeCap.Round))
        }
        // On top of the camera's picture, so it has its own dark ground in every theme.
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0xCC111113)).padding(24.dp, 16.dp).semantics { liveRegion = LiveRegionMode.Polite }, horizontalAlignment = Alignment.CenterHorizontally) {
            Txt(if (other > 0) tr("This QR code is not from Century", "QR นี้ไม่ใช่ของ Century") else tr("Point at the QR code on the computer", "ส่องไปที่ QR บนจอคอม"), Type.strong, Color(0xFFEDEDEF), align = TextAlign.Center)
            Txt(if (other > 0) tr("Use the one from Add phone on the computer", "ใช้ QR จากหน้า เพิ่มมือถือ บนคอม") else tr("On the computer: Settings > Relays > Add phone", "บนคอม: ตั้งค่า > รีเลย์ > เพิ่มมือถือ"), Type.small, Color(0xFFA1A1A8), align = TextAlign.Center)
        }
    }
    Btn(tr("Type it instead", "กรอกเองแทน"), Modifier.fillMaxWidth().navigationBarsPadding().padding(24.dp, 8.dp), Look.Ghost, onClick = back)
}

private val hints = mapOf(DecodeHintType.TRY_HARDER to true, DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.CHARACTER_SET to "UTF-8")

/** The text of a QR code in one picture of the camera, or null. */
private fun read(image: ImageProxy): String? {
    val grey = image.planes[0]; val bytes = ByteArray(grey.buffer.remaining()).also { grey.buffer.get(it) }
    if (grey.pixelStride != 1 || bytes.size < grey.rowStride * (image.height - 1) + image.width) return null
    return runCatching { QRCodeReader().decode(BinaryBitmap(HybridBinarizer(PlanarYUVLuminanceSource(bytes.copyOf(grey.rowStride * image.height), grey.rowStride, image.height, 0, 0, image.width, image.height, false))), hints).text }.getOrNull()
}

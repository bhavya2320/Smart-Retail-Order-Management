package com.vyaparmitra.app.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

private val LightColors = lightColorScheme(
    primary = BrandIndigo,
    onPrimary = SurfaceLight,
    primaryContainer = BrandIndigoSoft,
    onPrimaryContainer = BrandNavy,
    secondary = BrandPurple,
    onSecondary = SurfaceLight,
    tertiary = BrandBlue,
    background = CanvasLight,
    onBackground = InkLight,
    surface = SurfaceLight,
    onSurface = InkLight,
    surfaceVariant = SurfaceMutedLight,
    onSurfaceVariant = InkSecondaryLight,
    outline = LineLight,
    outlineVariant = LineLight,
    error = StatusError,
    onError = SurfaceLight,
)

private val DarkColors = darkColorScheme(
    primary = BrandIndigoDark,
    onPrimary = CanvasDark,
    primaryContainer = BrandIndigo,
    onPrimaryContainer = SurfaceLight,
    secondary = BrandPurple,
    onSecondary = SurfaceLight,
    tertiary = BrandBlue,
    background = CanvasDark,
    onBackground = InkDark,
    surface = SurfaceDark,
    onSurface = InkDark,
    surfaceVariant = SurfaceMutedDark,
    onSurfaceVariant = InkSecondaryDark,
    outline = LineDark,
    outlineVariant = LineDark,
    error = Color(0xFFF87171),
    onError = CanvasDark,
)

@Composable
fun VyaparMitraTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colorScheme = if (darkTheme) DarkColors else LightColors
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as Activity).window
            window.statusBarColor = colorScheme.background.toArgb()
            window.navigationBarColor = colorScheme.background.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !darkTheme
                isAppearanceLightNavigationBars = !darkTheme
            }
        }
    }
    MaterialTheme(colorScheme = colorScheme, typography = VyaparTypography, content = content)
}

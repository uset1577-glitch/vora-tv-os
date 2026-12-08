package com.vora.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_LAUNCH_SCREENSAVER = "vora_launch_screensaver";

    private boolean hasPausedOnce = false;
    private boolean pendingLaunchScreensaver = false;
    private BroadcastReceiver screenOnReceiver;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LauncherPlugin.class);
        super.onCreate(savedInstanceState);

        try {
            applyKeepScreenOn();
            ensureWebViewFocus();
            handleScreensaverIntent(getIntent());

            // En un Launcher real, el botón Atrás navega dentro de la interfaz TV y nunca cierra el Home
            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    try {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().post(() -> {
                                if (getBridge() != null && getBridge().getWebView() != null) {
                                    getBridge().getWebView().evaluateJavascript(
                                        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'BrowserBack', code: 'BrowserBack', keyCode: 4, bubbles: true, cancelable: true }));",
                                        null
                                    );
                                }
                            });
                        }
                    } catch (Exception ignored) {
                    }
                }
            });

            // Detectar encendido de pantalla de la TV para refrescar recomendaciones automáticamente
            screenOnReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (Intent.ACTION_SCREEN_ON.equals(intent.getAction())) {
                        applyKeepScreenOn();
                        ensureWebViewFocus();
                        dispatchResumeEvent("screen_on");
                    }
                }
            };
            IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_ON);
            // Intent.ACTION_SCREEN_ON es broadcast del sistema de Android; en Android 14+ usar RECEIVER_EXPORTED
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ContextCompat.registerReceiver(this, screenOnReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
            } else {
                registerReceiver(screenOnReceiver, filter);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyKeepScreenOn();
        ensureWebViewFocus();
        handleScreensaverIntent(intent);
    }

    @Override
    public void onPause() {
        super.onPause();
        hasPausedOnce = true;
    }

    @Override
    public void onResume() {
        super.onResume();
        applyKeepScreenOn();
        ensureWebViewFocus();
        if (hasPausedOnce) {
            hasPausedOnce = false;
            dispatchResumeEvent("app_resume");
        }
        if (pendingLaunchScreensaver) {
            pendingLaunchScreensaver = false;
            dispatchLaunchScreensaver();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyKeepScreenOn();
            ensureWebViewFocus();
            dispatchResumeEvent("window_focus");
        }
    }

    @Override
    public void onDestroy() {
        if (screenOnReceiver != null) {
            try {
                unregisterReceiver(screenOnReceiver);
            } catch (Exception ignored) {
            }
            screenOnReceiver = null;
        }
        super.onDestroy();
    }

    private void ensureWebViewFocus() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                android.webkit.WebView webView = getBridge().getWebView();
                webView.post(() -> {
                    try {
                        webView.setFocusable(true);
                        webView.setFocusableInTouchMode(true);
                        if (!webView.hasFocus()) {
                            webView.requestFocus();
                        }
                    } catch (Exception ignored) {
                    }
                });
            }
        } catch (Exception ignored) {
        }
    }

    private void applyKeepScreenOn() {
        try {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().setKeepScreenOn(true);
            }
        } catch (Exception ignored) {
        }
    }

    private void handleScreensaverIntent(Intent intent) {
        if (intent != null && intent.getBooleanExtra(EXTRA_LAUNCH_SCREENSAVER, false)) {
            intent.removeExtra(EXTRA_LAUNCH_SCREENSAVER);
            pendingLaunchScreensaver = true;
            dispatchLaunchScreensaver();
        }
    }

    private void dispatchLaunchScreensaver() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('voraLaunchScreensaver'));",
                    null
                )
            );
        }
    }

    private void dispatchResumeEvent(String reason) {
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('voraTvResume', { detail: { reason: '" + reason + "' } }));",
                    null
                )
            );
        }
    }
}

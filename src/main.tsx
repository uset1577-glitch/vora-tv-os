import { Component, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { TvBootIntro } from './components/TvBootIntro';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Error inesperado en la interfaz',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('VORA TV OS ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-screen h-screen bg-[#080A0E] text-white flex flex-col items-center justify-center p-8 text-center gap-4">
          <h1 className="text-2xl font-bold tracking-tight">VORA TV OS</h1>
          <p className="text-sm text-zinc-400 max-w-md">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 rounded-full bg-white text-zinc-950 text-sm font-semibold hover:bg-zinc-200 transition-colors"
          >
            Reiniciar launcher
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const loadAppModule = () => import('./App.tsx');
const LazyApp = lazy(loadAppModule);

const appContainer = document.getElementById('root')!;
const appRoot = createRoot(appContainer);

let introHost = document.getElementById('vora-intro-root');
if (!introHost) {
  introHost = document.createElement('div');
  introHost.id = 'vora-intro-root';
  document.body.appendChild(introHost);
}
const introRoot = createRoot(introHost);

let appPrefetched = false;
let appMountScheduled = false;
let appMounted = false;
let introCompleted = false;

const renderDeferredApp = (isIntroActive: boolean) => {
  appMounted = true;
  appRoot.render(
    <RootErrorBoundary>
      <Suspense fallback={<div className="w-screen h-screen bg-black" />}>
        <LazyApp isBootIntroActive={isIntroActive} />
      </Suspense>
    </RootErrorBoundary>
  );
};

// Paso 2: Precargar el chunk JS sin montar DOM primero (1.6s) y luego montar App en la pausa estática (3.15s)
// para que no compita ni con los trazos iniciales ni con el fade-out final (4.3s-5.0s)
const scheduleDeferredAppLoad = () => {
  if (appMountScheduled) return;
  appMountScheduled = true;

  window.setTimeout(() => {
    if (!appPrefetched && !introCompleted) {
      appPrefetched = true;
      void loadAppModule();
    }
  }, 1600);

  window.setTimeout(() => {
    if (introCompleted || appMounted) return;
    window.requestAnimationFrame(() => {
      if (!introCompleted && !appMounted) {
        renderDeferredApp(true);
      }
    });
  }, 3150);
};

// Paso 3: Al finalizar la animación de entrada, desmontar y hacer .remove() completo del contenedor y capas de la intro
const cleanupIntroFromDom = () => {
  if (introCompleted) return;
  introCompleted = true;

  if (!appMountScheduled) {
    appMountScheduled = true;
  }
  renderDeferredApp(false);
  window.dispatchEvent(new CustomEvent('voraBootIntroComplete'));

  window.requestAnimationFrame(() => {
    introRoot.unmount();
    if (introHost) {
      introHost.querySelectorAll('[data-vora-intro-gpu="true"], [data-vora-intro-container="true"]').forEach((node) => {
        node.remove();
      });
      introHost.remove();
      introHost = null;
    }
  });
};

// Paso 1 (Critical Path): En el primer milisegundo renderizar ÚNICAMENTE la intro principal
introRoot.render(
  <TvBootIntro
    isOpen
    onStarted={scheduleDeferredAppLoad}
    onComplete={cleanupIntroFromDom}
  />
);

import { registerSW } from 'virtual:pwa-register';
import { showToast } from '../ui/toasts.tsx';

let activateUpdate: ((reload?: boolean) => Promise<void>) | null = null;
let updateReady = false;

export function startServiceWorker(): void {
  activateUpdate = registerSW({
    onNeedRefresh() {
      updateReady = true;
      showToast({
        text: 'A new version is ready',
        sticky: true,
        action: { label: 'Reload', run: reloadForUpdate },
      });
    },
    onRegisterError: (error) => console.error('Service worker failed', error),
  });
}

export function reloadForUpdate(): void {
  if (updateReady) void activateUpdate?.(true);
  else void checkAndReload();
}

/** The server refused this version, but the browser has not noticed the new one yet. */
async function checkAndReload(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration();
  await registration?.update().catch(() => {});
  registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
  location.reload();
}

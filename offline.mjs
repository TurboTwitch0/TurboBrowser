function checkOfflineCopy(worker) {
  if (!worker) return Promise.resolve(null);
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const finish = result => {
      clearTimeout(timer);
      port1.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 4000);
    port1.onmessage = event => finish(event.data);
    try {
      worker.postMessage({ type: 'turbobrowser-offline-status' }, [port2]);
    } catch {
      finish(null);
    }
  });
}

export async function registerOffline({ status } = {}) {
  function show(message) {
    if (status) {
      status.textContent = message;
      status.hidden = false;
    }
  }
  try {
    if (!globalThis.isSecureContext || !navigator.serviceWorker) {
      show('Offline access is unavailable in this browser.');
      return null;
    }
    show('Preparing offline access…');
    const script = new URL('./service-worker.js', import.meta.url);
    const scope = new URL('./', import.meta.url);
    const serviceWorkers = navigator.serviceWorker;
    let registration;
    try {
      registration = await serviceWorkers.register(script, { scope, updateViaCache: 'none' });
    } catch {
      // On an offline restart, a previously installed worker can still serve the app.
      registration = await serviceWorkers.getRegistration(scope);
      if (registration?.scope !== scope.href || !registration.active) {
        show('Offline access could not be prepared. You can still use TurboBrowser online.');
        return null;
      }
    }
    let statusCheck = 0;
    async function refreshStatus() {
      const revision = ++statusCheck;
      const worker = registration.active;
      if (!worker) {
        if (registration.installing || registration.waiting) show('Preparing offline access…');
        else show('Offline access could not be prepared. Try reloading when you’re online.');
        return;
      }
      const availability = await checkOfflineCopy(worker);
      if (revision !== statusCheck) return;
      if (!availability?.ready) {
        show('Offline access could not be verified. Try reloading when you’re online.');
        return;
      }
      const copy = availability.picks ? 'The catalog, Reader, and last saved daily picks' : 'The catalog and Reader';
      show(`${navigator.onLine === false ? 'You’re offline. ' : ''}${copy} are available offline.`);
    }
    const watchInstallation = () => {
      registration.installing?.addEventListener('statechange', refreshStatus);
    };
    watchInstallation();
    registration.addEventListener('updatefound', watchInstallation);
    serviceWorkers.addEventListener('controllerchange', refreshStatus);
    globalThis.addEventListener('online', refreshStatus);
    globalThis.addEventListener('offline', refreshStatus);
    void refreshStatus();
    return registration;
  } catch {
    show('Offline access could not be prepared. You can still use TurboBrowser online.');
    return null;
  }
}

import CreativeEditorSDK from '@cesdk/cesdk-js';
import Example from './browser';

/**
 * App entry point.
 *
 * - License is read from the `VITE_CESDK_LICENSE` environment variable
 *   (`.env.local` locally, environment variables on Cloudflare Pages).
 *   Without a license CE.SDK runs in trial mode with a watermark.
 * - A loading overlay is shown while the editor initializes and an error
 *   overlay with a retry button is shown if initialization fails.
 */

const loadingOverlay = document.getElementById('loading-overlay');
const errorOverlay = document.getElementById('error-overlay');
const errorOverlayMessage = document.getElementById('error-message');
const reloadButton = document.getElementById('reload-button');

function showFatalError(message: string, error: unknown): void {
  console.error(message, error);
  if (loadingOverlay) {
    loadingOverlay.remove();
  }
  if (errorOverlay && errorOverlayMessage) {
    const detail = error instanceof Error ? error.message : String(error);
    errorOverlayMessage.textContent = detail
      ? `${message}: ${detail}`
      : message;
    errorOverlay.classList.remove('hidden');
  }
}

if (reloadButton) {
  reloadButton.addEventListener('click', () => {
    window.location.reload();
  });
}

const license = import.meta.env.VITE_CESDK_LICENSE;

if (!license) {
  // Trial mode still works — it only adds a watermark.
  console.info(
    '[RemoveBG] No VITE_CESDK_LICENSE found — running in trial mode. ' +
      'Set the variable in .env.local (or in your hosting environment) to remove the watermark.'
  );
}

const config = {
  ...(license ? { license } : {}),
  userId: 'removebg-user'
};

CreativeEditorSDK.create('#cesdk_container', config)
  .then(async (cesdk) => {
    // Expose cesdk on window — handy for debugging in the browser console.
    (window as any).cesdk = cesdk;

    // Instantiate and load the example plugin (sets up the design editor
    // configuration, asset sources and the background removal plugin).
    await cesdk.addPlugin(new Example());

    if (loadingOverlay) {
      loadingOverlay.remove();
    }
  })
  .catch((error: unknown) => {
    showFatalError('Failed to initialize the editor', error);
  });

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { ErrorBoundary } from 'react-error-boundary';
import App from './App';
import { Studio } from './studio/Studio';
import './consume-worker';

const rootEl = document.querySelector('#root');
if (!rootEl) {
    throw new Error("Can't find rootEl!");
}
const root = createRoot(rootEl);
root.render(
    <StrictMode>
        <ErrorBoundary fallbackRender={Fallback}>
            <Root />
        </ErrorBoundary>
    </StrictMode>,
);

/** MKStudio by default; `#classic` opens the original img-viewer screens. */
function Root() {
    const [classic, setClassic] = useState(() => location.hash === '#classic');
    useEffect(() => {
        const onHash = () => setClassic(location.hash === '#classic');
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);
    if (classic) {
        return (
            <>
                <button
                    type="button"
                    style={{ position: 'fixed', top: 8, right: 12, zIndex: 10 }}
                    onClick={() => {
                        location.hash = '';
                    }}
                >
                    Back to MKStudio
                </button>
                <App />
            </>
        );
    }
    return (
        <Studio
            onClassic={() => {
                location.hash = 'classic';
            }}
        />
    );
}

function Fallback() {
    return (
        <div style={{ color: 'darkred' }}>
            It seems I have no power here. Consult the Console in Devtools
            (F12), and file a GitHub issue.
        </div>
    );
}

const registerServiceWorker = async () => {
    if ('serviceWorker' in navigator) {
        try {
            const registration = await navigator.serviceWorker.register(
                new URL('./service-worker.ts', import.meta.url),
            );
            await registration.update();
            if (registration.installing) {
                console.log('Service worker installing');
            } else if (registration.waiting) {
                console.log('Service worker installed');
            } else if (registration.active) {
                console.log('Service worker active');
            }
        } catch (error) {
            console.error(`Registration failed with ${error}`);
        }
    }
};

registerServiceWorker();

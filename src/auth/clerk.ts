// ============================================================================
// Optional sign-in with Clerk. Without VITE_CLERK_PUBLISHABLE_KEY nothing from
// Clerk loads and the plain profile icon stays. If Clerk can't load, the app
// works as usual. Signing in doesn't sync or unlock anything yet: progress
// stays in this browser, and no server trusts this sign-in. A server has to
// verify Clerk's session token before it can.
// ============================================================================

import type { Clerk } from '@clerk/clerk-js';
import { el } from '../ui/dom';

const KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim();
const UI_TIMEOUT_MS = 15_000;

// ProveCode's colors (base.css) for Clerk's screens
const APPEARANCE = {
  variables: {
    colorPrimary: '#2cbb5d',
    colorPrimaryForeground: '#10210f',
    colorBackground: '#282828',
    colorForeground: '#eff1f6',
    colorMutedForeground: '#a3a3a3',
    colorNeutral: '#eff1f6',
    colorInput: '#303030',
    colorInputForeground: '#eff1f6'
  }
};

let loading: Promise<Clerk> | null = null;
/** Every place that shows the account, and what it shows now. */
const slots = new Map<HTMLElement, 'avatar' | 'signed-out' | 'signed-in'>();

/** The Clerk instance's address, which is part of its publishable key. */
function clerkDomain(): string | null {
  const encoded = /^pk_(?:test|live)_(.+)$/.exec(KEY ?? '')?.[1];
  if (!encoded) return null;
  try {
    const decoded = atob(encoded);
    const domain = decoded.slice(0, -1);
    return decoded.endsWith('$') && /^[a-z0-9.-]+\.[a-z]+$/i.test(domain) ? domain : null;
  } catch {
    return null;
  }
}

/** Clerk's sign-in screens, loaded from the instance as Clerk's docs describe. */
function loadClerkUI(domain: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      reject(new Error("Clerk's sign-in screens couldn't load"));
    };
    const timer = window.setTimeout(fail, UI_TIMEOUT_MS);
    script.src = `https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => { clearTimeout(timer); resolve(); };
    script.onerror = () => { clearTimeout(timer); fail(); };
    document.head.append(script);
  });
}

function loadClerk(domain: string): Promise<Clerk> {
  if (!loading) {
    loading = (async () => {
      const [{ Clerk }] = await Promise.all([import('@clerk/clerk-js'), loadClerkUI(domain)]);
      const clerk = new Clerk(KEY!);
      await clerk.load({
        appearance: APPEARANCE,
        // The name the script above uses (from Clerk's quickstart)
        ui: { ClerkUI: (window as any).__internal_ClerkUICtor }
      });
      clerk.addListener(() => slots.forEach((_state, slot) => update(clerk, slot)));
      return clerk;
    })();
    loading.catch(() => { loading = null; }); // the next page that asks tries again
  }
  return loading;
}

function update(clerk: Clerk, slot: HTMLElement): void {
  if (!slot.isConnected) { // its page was drawn again
    if (slots.get(slot) === 'signed-in') clerk.unmountUserButton(slot.firstElementChild as HTMLDivElement);
    slots.delete(slot);
    return;
  }
  const next = clerk.user ? 'signed-in' : 'signed-out';
  const now = slots.get(slot);
  if (now === next) return;
  if (now === 'signed-in') clerk.unmountUserButton(slot.firstElementChild as HTMLDivElement);
  slots.set(slot, next);
  slot.title = '';
  slot.classList.remove('avatar');
  slot.classList.add('account');

  if (next === 'signed-in') {
    const holder = el('div') as HTMLDivElement;
    slot.replaceChildren(holder);
    clerk.mountUserButton(holder);
  } else {
    const button = el('button', 'sign-in', 'Sign in');
    button.title = 'Optional. Your progress stays in this browser.';
    button.addEventListener('click', () => {
      // Come back to the same page after signing in or up
      clerk.openSignIn({ fallbackRedirectUrl: location.href, signUpFallbackRedirectUrl: location.href });
    });
    slot.replaceChildren(button);
  }
}

/** Show the account in place of a profile icon, if Clerk is set up. */
export async function mountAccount(slot: HTMLElement | null): Promise<void> {
  if (!slot || !KEY) return;
  const domain = clerkDomain();
  if (!domain) {
    console.warn("VITE_CLERK_PUBLISHABLE_KEY isn't a Clerk publishable key (pk_test_... or pk_live_...), so sign-in is off.");
    return;
  }
  slots.set(slot, 'avatar');
  try {
    update(await loadClerk(domain), slot);
  } catch (err) {
    slots.delete(slot);
    console.warn('Sign-in is unavailable:', (err as Error).message);
  }
}

/**
 * Returns the loaded Clerk instance if Clerk is configured and loaded,
 * or null if Clerk is not configured / failed to load.
 * Used to wire Clerk user identity into Flagsmith without altering auth flow.
 */
export async function getClerkInstance(): Promise<import('@clerk/clerk-js').Clerk | null> {
  if (!KEY) return null;
  const domain = clerkDomain();
  if (!domain) return null;
  try {
    return await loadClerk(domain);
  } catch {
    return null;
  }
}

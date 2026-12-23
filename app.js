import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://nxtyyicerkxejrotnrnc.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_sfCJ2cOLaq2X9z49MoRRQA_wr5lsUNf';
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
});

const menuButton = document.querySelector('.menu-toggle');
const navigation = document.querySelector('.nav');

menuButton?.addEventListener('click', () => {
  const isOpen = navigation.classList.toggle('open');
  menuButton.setAttribute('aria-expanded', String(isOpen));
});

navigation?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    navigation.classList.remove('open');
    menuButton?.setAttribute('aria-expanded', 'false');
  });
});

const authForm = document.querySelector('#auth-form');
const authStatus = document.querySelector('#auth-status');
const authModeButton = document.querySelector('#auth-mode');
const authSubmit = document.querySelector('#auth-submit');
const resendButton = document.querySelector('#resend-confirmation');
const accountView = document.querySelector('#account-view');
const accountEmail = document.querySelector('#account-email');
const memberName = document.querySelector('#member-name');
const signOutButton = document.querySelector('#sign-out');
const displayNameInput = document.querySelector('#display-name');
const displayNameLabel = document.querySelector('label[for="display-name"]');
const emailInput = document.querySelector('#auth-email');
const passwordInput = document.querySelector('#auth-password');
let isSignIn = false;

function showMessage(message, isError = false) {
  if (!authStatus) return;
  authStatus.textContent = message;
  authStatus.classList.toggle('is-error', isError);
}

function setSignedIn(user) {
  if (!authForm || !accountView) return;
  const signedIn = Boolean(user);
  authForm.hidden = signedIn;
  accountView.hidden = !signedIn;

  if (signedIn) {
    accountEmail.textContent = user.email || 'Signed-in account';
    if (memberName) memberName.textContent = user.user_metadata?.display_name || user.email?.split('@')[0] || 'Member';
    showMessage('Login successful. Your AdPerks account is connected.');
  } else {
    accountEmail.textContent = '';
    showMessage('You are signed out. Create an account or sign in to continue.');
  }
}

function setAuthMode(signIn) {
  isSignIn = signIn;
  if (resendButton) resendButton.hidden = false;
  if (displayNameLabel) displayNameLabel.hidden = signIn;
  if (displayNameInput) displayNameInput.hidden = signIn;
  if (authSubmit) authSubmit.textContent = signIn ? 'Sign in' : 'Create account';
  if (authModeButton) {
    authModeButton.textContent = signIn
      ? 'Need an account? Create one'
      : 'Already registered? Sign in';
  }
  passwordInput?.setAttribute('autocomplete', signIn ? 'current-password' : 'new-password');
  showMessage(signIn ? 'Enter your email and password.' : 'Create your AdPerks account.');
}

authModeButton?.addEventListener('click', () => setAuthMode(!isSignIn));

authForm?.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = emailInput?.value.trim() || '';
  const password = passwordInput?.value || '';
  const displayName = displayNameInput?.value.trim() || '';

  if (!email || !password) {
    showMessage('Enter your email address and password.', true);
    return;
  }

  authSubmit.disabled = true;
  authSubmit.textContent = isSignIn ? 'Signing in…' : 'Creating…';
  showMessage('Connecting securely to AdPerks…');

  try {
    if (isSignIn) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data.session || !data.user) {
        showMessage('Sign-in did not create an active session. Check your email confirmation and try again.', true);
        return;
      }
      setSignedIn(data.user);
      authForm.reset();
    } else {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: displayName || 'AdPerks Member' },
          emailRedirectTo: 'https://adperks.github.io/AdPerks/'
        }
      });
      if (error) throw error;

      if (data.session && data.user) {
        setSignedIn(data.user);
        authForm.reset();
      } else {
        showMessage('Account created. Check your email for the confirmation link. If it did not arrive, you can request another below.');
        if (resendButton) resendButton.hidden = false;
        authForm.reset();
      }
    }
  } catch (error) {
    if (String(error.message || '').toLowerCase().includes('email not confirmed') && resendButton) {
      resendButton.hidden = false;
    }
    showMessage(error.message || 'Unable to complete account request. Please try again.', true);
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = isSignIn ? 'Sign in' : 'Create account';
  }
});

resendButton?.addEventListener('click', async () => {
  const email = emailInput?.value.trim() || '';
  if (!email) {
    showMessage('Enter the same email address used to create your account first.', true);
    emailInput?.focus();
    return;
  }
  resendButton.disabled = true;
  showMessage('Requesting a fresh confirmation email…');
  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: 'https://adperks.github.io/AdPerks/' }
    });
    if (error) throw error;
    showMessage('If this account is still awaiting confirmation, a new confirmation email has been requested. Check Inbox and Spam.');
  } catch (error) {
    showMessage(error.message || 'Could not request another confirmation email. Please wait and try again.', true);
  } finally {
    resendButton.disabled = false;
  }
});

signOutButton?.addEventListener('click', async () => {
  signOutButton.disabled = true;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setSignedIn(null);
    authForm?.reset();
  } catch (error) {
    showMessage(error.message || 'Unable to sign out. Please try again.', true);
  } finally {
    signOutButton.disabled = false;
  }
});

// Register the listener before checking the existing session so auth changes
// are reflected immediately in the account panel.
supabase.auth.onAuthStateChange((_event, session) => {
  setSignedIn(session?.user ?? null);
});

// Handle browser-independent Supabase email confirmation links that carry
// token_hash and type=email in the query string.
const callbackParams = new URLSearchParams(window.location.search);
const confirmationToken = callbackParams.get('token_hash');
const confirmationType = callbackParams.get('type');
if (confirmationToken && confirmationType === 'email') {
  showMessage('Verifying your email address…');
  try {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: confirmationToken,
      type: 'email'
    });
    if (error) throw error;
    window.history.replaceState({}, document.title, window.location.pathname);
    setSignedIn(data.user ?? null);
    showMessage('Email confirmed successfully. You can now use your AdPerks account.');
  } catch (error) {
    showMessage(error.message || 'Email confirmation could not be completed. Request a fresh confirmation email.', true);
  }
}

try {
  // A missing session is the normal signed-out state, not an application error.
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  if (sessionData.session) {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    setSignedIn(data.user ?? null);
  } else {
    setSignedIn(null);
  }
} catch (error) {
  showMessage(error.message || 'Could not check your AdPerks session. Refresh the page and try again.', true);
}

const year = document.querySelector('#year');
if (year) year.textContent = new Date().getFullYear();

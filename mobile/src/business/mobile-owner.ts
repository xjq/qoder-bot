import { BusinessOwner } from './owner';
import { createMobileRuntime } from './runtime';
import { createSecureCredentials } from './credentials';
import { createUiPrefs } from './ui-prefs';

export function createMobileOwner() {
  return new BusinessOwner(createMobileRuntime(), createUiPrefs({ credentials: createSecureCredentials() }));
}
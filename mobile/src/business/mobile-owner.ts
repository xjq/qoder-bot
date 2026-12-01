import { BusinessOwner } from './owner';
import { createMobileRuntime } from './runtime';

export function createMobileOwner() {
  return new BusinessOwner(createMobileRuntime());
}
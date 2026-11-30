import { expect, test } from 'bun:test';
import { canActivateProviderInProduction, PROVIDER_POLICIES } from '@/features/tools/utils/provider-policy';

test('production activation denies when entitlement not verified', () => {
  const policy = { ...PROVIDER_POLICIES['ola-maps'], entitlementVerified: false, productionActivationPermitted: true };
  const result = canActivateProviderInProduction(policy);
  expect(result.allowed).toBe(false);
  expect(result.reason).toBe('Paid plan entitlement has not been verified');
});

test('production activation allows when entitlement verified', () => {
  const policy = { ...PROVIDER_POLICIES['ola-maps'], entitlementVerified: true, productionActivationPermitted: true };
  const result = canActivateProviderInProduction(policy);
  expect(result.allowed).toBe(true);
});

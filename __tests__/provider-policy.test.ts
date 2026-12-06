import { expect, test } from 'bun:test';
import {
  canActivateProviderForExecution,
  canActivateProviderInProduction,
  executeWithProviderGuard,
  PROVIDER_POLICIES,
} from '@/features/tools/utils/provider-policy';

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

test('execution denies unverified pricing even when development activation is permitted', () => {
  const policy = {
    ...PROVIDER_POLICIES['pollinations-images'],
    devActivationPermitted: true,
  };
  const result = canActivateProviderForExecution(policy);
  expect(result.allowed).toBe(false);
  expect(result.reason).toBe('Provider pricing is unverified');
});

test('provider guard rejects unknown pricing before invoking any provider request', async () => {
  let providerCalls = 0;
  const policy = PROVIDER_POLICIES['pollinations-images'];

  await expect(executeWithProviderGuard({
    policy,
    userId: 'test-user',
    requestId: 'image-budget-guard-test',
    operation: 'generate',
  }, async () => {
    providerCalls += 1;
    return 'unexpected';
  })).rejects.toThrow('Provider pricing is unverified');

  expect(providerCalls).toBe(0);
});

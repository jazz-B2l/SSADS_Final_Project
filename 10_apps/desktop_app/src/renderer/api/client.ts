import type { BankApi, MockLabDemoControls } from './types';
import { createMockBankApi } from './mock/mockApi';

/**
 * Single API provider boundary.
 * To connect the real backend API later, replace `createMockBankApi().api` with your
 * HTTP/IPC `BankApi` implementation and leave `labDemoControls` undefined.
 */
const mockInstance = createMockBankApi();

export const bankApi: BankApi = mockInstance.api;
export const labDemoControls: MockLabDemoControls | null = mockInstance.labDemoControls;

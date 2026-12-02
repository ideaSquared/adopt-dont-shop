import { apiService } from '../services/api-service';
import { createGatewayClient } from './gateway-client';

// The typed client over the shared `apiService` instance, for app code that
// calls the gateway directly (hooks, app service modules).
export const gatewayClient = createGatewayClient(apiService);

// The shared apiService. In the browser it uses relative URLs, which is what this app needs: it
// reaches the gateway (/api) and the ops service (/ops/v1) only through its own dev server
// (vite.config.ts), whatever VITE_API_BASE_URL says in .env.
export { apiService } from '@adopt-dont-shop/lib.api';

// One route module draws every page: the file in content/ that matches the address.
import { index, type RouteConfig, route } from '@react-router/dev/routes'

export default [
  index('routes/page.tsx', { id: 'home' }),
  route('*', 'routes/page.tsx'),
] satisfies RouteConfig

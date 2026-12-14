import { LOCAL_SERVER_PROXY_HOST } from './dev.config'
import { createViteConfig } from './vite.config'

export default createViteConfig(LOCAL_SERVER_PROXY_HOST)

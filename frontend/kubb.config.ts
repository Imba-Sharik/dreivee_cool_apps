import { pluginAxios } from '@kubb/plugin-axios'
import { pluginReactQuery } from '@kubb/plugin-react-query'
import { pluginTs } from '@kubb/plugin-ts'

export default defineConfig({
  input: './openapi.yaml',
  output: { path: './src/shared/api/generated', clean: true },
  plugins: [pluginTs(), pluginAxios(), pluginReactQuery({ client: 'axios', hooks: true })],
})
import { defineConfig } from 'kubb/config'

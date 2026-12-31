import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { openFeed } from './feed.js'
import { createServer } from './tools.js'

const feed = await openFeed(38473)
const server = createServer(feed)
process.stdin.once('end', () => feed.close())
await server.connect(new StdioServerTransport())

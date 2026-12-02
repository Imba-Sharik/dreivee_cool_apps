"""QA-only HTTPS tunnel for the three speech experiment providers."""
import asyncio


PROVIDERS = {"api.groq.com:443", "api.openai.com:443", "api.fish.audio:443"}


async def pipe(source, destination):
    while chunk := await source.read(16384):
        destination.write(chunk)
        await destination.drain()
    if destination.can_write_eof():
        destination.write_eof()


async def tunnel(reader, writer):
    upstream = None
    try:
        header = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 3)
        method, authority, version = header.split(b"\r\n", 1)[0].decode("ascii").split()
        if method != "CONNECT" or authority not in PROVIDERS or version not in ("HTTP/1.0", "HTTP/1.1"):
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            return
        remote, upstream = await asyncio.wait_for(asyncio.open_connection(authority.rsplit(":", 1)[0], 443), 5)
        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        await writer.drain()
        async with asyncio.TaskGroup() as group:
            group.create_task(pipe(reader, upstream))
            group.create_task(pipe(remote, writer))
    except (OSError, ValueError, TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ExceptionGroup):
        pass
    finally:
        if upstream is not None:
            upstream.close()
        writer.close()


async def main():
    async with await asyncio.start_server(tunnel, "0.0.0.0", 8080, limit=8192) as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())

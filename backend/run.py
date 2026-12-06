"""Launch loopback API from an explicitly provisioned config; never install/download."""
import argparse
from pathlib import Path
from llm.config import Settings
from llm.offline import install_guard


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--config",type=Path,required=True)
    args=p.parse_args()
    config=args.config.absolute()
    settings=Settings.load(config)
    # Uvicorn must not read proxy headers from untrusted clients.
    install_guard()
    import uvicorn
    from .main import create_app
    uvicorn.run(create_app(config),host="127.0.0.1",port=settings.BIND_PORT,
                loop="asyncio",http="h11",workers=1,proxy_headers=False,
                access_log=False,log_level="warning",server_header=False)


if __name__=="__main__":
    main()

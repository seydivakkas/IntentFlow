"""Start Streamlit with loopback only, Studio dark base theme, and telemetry disabled."""
import argparse
import os
from pathlib import Path
from llm.config import Settings
from llm.offline import install_guard


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--port", type=int, default=8501)
    args = p.parse_args()
    config = args.config.absolute()
    Settings.load(config)
    if not 1 <= args.port <= 65535:
        p.error("invalid port")
    os.environ["INTENTFLOW_CONFIG"] = str(config)
    os.environ["STREAMLIT_BROWSER_GATHER_USAGE_STATS"] = "false"
    os.environ["STREAMLIT_SERVER_ADDRESS"] = "127.0.0.1"
    os.environ["STREAMLIT_SERVER_HEADLESS"] = "true"
    install_guard()
    from streamlit.web import cli
    import sys

    sys.argv = [
        "streamlit",
        "run",
        str(Path(__file__).with_name("app.py")),
        "--server.address=127.0.0.1",
        f"--server.port={args.port}",
        "--server.headless=true",
        "--browser.gatherUsageStats=false",
        "--server.enableXsrfProtection=true",
        "--server.enableCORS=true",
        "--server.fileWatcherType=none",
        "--client.showErrorDetails=false",
        "--client.toolbarMode=minimal",
        "--theme.base=dark",
        "--theme.primaryColor=#5eead4",
        "--theme.backgroundColor=#0b1019",
        "--theme.secondaryBackgroundColor=#111a28",
        "--theme.textColor=#e1e8f1",
    ]
    raise SystemExit(cli.main())


if __name__ == "__main__":
    main()

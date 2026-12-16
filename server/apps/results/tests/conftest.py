"""Make ``apps.results`` importable when pytest is run from any directory.

The tests are pure functions and do not need Django settings; they only need the
``server/`` directory on ``sys.path`` so ``apps.results`` resolves as a package.
"""

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[3]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

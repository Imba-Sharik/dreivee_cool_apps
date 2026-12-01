"""Mint a short-lived diagnostic token from the trusted deployment environment."""
import os
import time
from uuid import uuid4

import jwt

if __name__ == "__main__":
    now = int(time.time())
    print(jwt.encode({
        "iss": "drive-assist", "aud": "drivee-wake-word", "sub": str(uuid4()),
        "iat": now, "exp": now + 60, "jti": str(uuid4()),
    }, os.environ["WAKE_JWT_SECRET"], algorithm="HS256"))

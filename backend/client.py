"""Bounded direct HTTP to the numeric local API, no proxies or redirects."""
import http.client
import json


class LocalAPIError(RuntimeError):
    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


class Client:
    def __init__(self,port):
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError("INVALID_PORT")
        self.port=port

    def call(self,method,path,body=None):
        if not path.startswith("/v1/") or "\r" in path or "\n" in path:
            raise ValueError("INVALID_LOCAL_ROUTE")
        conn=http.client.HTTPConnection("127.0.0.1",self.port,timeout=600)
        headers={"X-IntentFlow-Client":"local","Content-Type":"application/json"}
        try:
            data=json.dumps(body,ensure_ascii=False).encode() if body is not None else None
            conn.request(method,path,data,headers)
            response=conn.getresponse()
            payload=response.read(32*1024*1024+1)
            if len(payload)>32*1024*1024:
                raise LocalAPIError("LOCAL_RESPONSE_TOO_LARGE")
            value=json.loads(payload)
            if response.status>=400:
                raise LocalAPIError(value.get("error_code","LOCAL_API_ERROR"), status_code=response.status)
            if response.status<200 or response.status>=300:
                raise LocalAPIError("LOCAL_API_STATUS_INVALID", status_code=response.status)
            return value
        except (OSError,http.client.HTTPException,ValueError):
            raise LocalAPIError("LOCAL_API_UNAVAILABLE") from None
        finally:
            conn.close()

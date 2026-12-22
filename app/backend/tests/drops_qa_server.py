"""Disposable UI fixture. Run explicitly with uvicorn; never imported by production."""
import asyncio
from urllib.parse import parse_qs, urlparse

from app.main import app
from app.drops_import import service
from test_drops_import import MAIN, PRINT
from PIL import Image
import io

buffer=io.BytesIO()
Image.new('RGB',(600,800),'#f0e6d4').save(buffer,'PNG')
image=buffer.getvalue()

async def synthetic_fetch(client,url,image=False):
    await asyncio.sleep(.5)
    pattern=parse_qs(urlparse(url).query).get('id',['9001'])[0]
    if pattern=='9002':raise service.ImportFailure('blocked')
    return (globals()['image'],'image/png') if image else ((PRINT if 'pattern-print' in url else MAIN).replace('id=9001','id='+pattern).encode(),'text/html')

service.fetch_resource=synthetic_fetch

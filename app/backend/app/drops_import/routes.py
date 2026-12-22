from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import FileResponse
from app.auth.service import get_current_user
from app.core import foundation as f
from app.core.paths import resolve_direct_child
from . import service

router=APIRouter()

@router.post('/api/import/drops')
async def create(data:dict=Body(...), user=Depends(get_current_user)):
    try: return service.create_job(data.get('url'),user)
    except service.ImportFailure as exc: raise HTTPException(400,{'code':exc.code}) from None

@router.get('/api/import/drops/latest')
def latest(user=Depends(get_current_user)):
    return {'job':service.latest_job(user)}

@router.get('/api/import/drops/{job_id}')
def get(job_id:str,user=Depends(get_current_user)):
    return {'job':service.get_job(job_id,user)}

@router.post('/api/import/drops/{job_id}/cancel')
def cancel(job_id:str,user=Depends(get_current_user)):
    return {'job':service.cancel_job(job_id,user)}

@router.get('/api/recipes/{recipe_id}/drops-assets/{filename}')
def asset(recipe_id:str,filename:str,user=Depends(get_current_user)):
    if not service.re.fullmatch(r'image-\d{3}\.(jpg|png|gif|webp)',filename):
        raise HTTPException(404,'Asset not found')
    recipe_dir = resolve_direct_child(f.DATA_DIR, recipe_id)
    if recipe_dir is None:
        raise HTTPException(404, 'Asset not found')
    base = resolve_direct_child(recipe_dir, 'drops_assets')
    target = resolve_direct_child(base, filename) if base is not None else None
    if target is None or not target.is_file():
        raise HTTPException(404,'Asset not found')
    return FileResponse(target)

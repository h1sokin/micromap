"""Read only the requested Compose file via Git provider APIs; no clone or execution."""
import json
import os
from base64 import b64decode
from urllib.parse import urlsplit, quote
import httpx
from .graph import MAX_BYTES, GraphError


def build_request(repo: str, file_path: str, ref: str, token: str | None):
    parsed = urlsplit(repo.strip())
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise GraphError('Укажите обычную ссылку на репозиторий без токена, запроса и фрагмента.')
    if not file_path or file_path.startswith('/') or '..' in file_path.split('/') or not file_path.endswith(('.yaml','.yml')):
        raise GraphError('Укажите относительный путь к YAML-файлу Compose.')
    if any(ord(c)<32 for c in file_path+ref) or len(file_path)>180 or len(ref)>120:
        raise GraphError('Некорректный путь или ветка.')
    parts = [p for p in parsed.path.strip('/').split('/') if p]
    if any('..' in p or '%' in p or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._' for c in p) for p in parts):
        raise GraphError('Некорректная ссылка Git-репозитория.')
    if parts and parts[-1].endswith('.git'): parts[-1]=parts[-1][:-4]
    headers = {'User-Agent':'MicroMap/1.0'}
    if parsed.scheme == 'https' and parsed.netloc.lower() == 'github.com' and len(parts)==2:
        url=f'https://api.github.com/repos/{parts[0]}/{parts[1]}/contents/{quote(file_path,safe="/")}'
        headers['Accept']='application/vnd.github.raw+json'
        if token: headers['Authorization']='Bearer '+token
        params={'ref':ref} if ref else {}
    else:
        trusted = urlsplit(os.environ.get('MICROMAP_GITLAB_URL','https://gitlab.com'))
        if parsed.scheme != trusted.scheme or parsed.netloc.lower()!=trusted.netloc.lower() or len(parts)<2:
            raise GraphError('Поддерживаются GitHub и настроенный GitLab. Произвольные адреса запрещены.')
        if trusted.scheme != 'https' and os.environ.get('MICROMAP_ALLOW_HTTP_GITLAB')!='1':
            raise GraphError('GitLab должен использовать HTTPS; HTTP требует явной настройки для локального стенда.')
        project=quote('/'.join(parts),safe='')
        url=f'{trusted.scheme}://{trusted.netloc}/api/v4/projects/{project}/repository/files/{quote(file_path,safe="")}/raw'
        headers['Accept']='application/octet-stream'
        if token: headers['PRIVATE-TOKEN']=token
        params={'ref':ref or 'HEAD'}
    return url, headers, params


async def fetch_compose(repo: str, file_path: str, ref: str, token: str | None) -> str:
    url, headers, params = build_request(repo,file_path,ref,token)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12),follow_redirects=False) as client:
            async with client.stream('GET',url,headers=headers,params=params) as response:
                if response.status_code!=200:
                    raise GraphError('Не удалось открыть Compose: проверьте путь, ветку и токен чтения.')
                data=bytearray()
                for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data)>MAX_BYTES: raise GraphError('Размер Compose превышает 512 КБ.')
    except httpx.HTTPError as exc:
        raise GraphError('Не удалось соединиться с Git-провайдером.') from exc
    try: return data.decode('utf-8-sig')
    except UnicodeDecodeError as exc: raise GraphError('Файл должен быть в UTF-8.') from exc

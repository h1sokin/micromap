"""Parse Compose declarations without starting containers or expanding secrets."""
from __future__ import annotations
from collections import defaultdict, deque
from math import cos, sin, tau, isfinite
import re
import yaml

MAX_BYTES = 512_000
MAX_SERVICES = 100
MAX_EDGES = 500
SERVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")

class GraphError(ValueError):
    pass


def parse_compose(content: str) -> dict:
    if not content.strip() or len(content.encode('utf-8')) > MAX_BYTES:
        raise GraphError('Compose-файл пуст или превышает 512 КБ.')
    try:
        # SafeLoader rejects Python objects; limit aliases and scanner size.
        aliases = sum(isinstance(t, yaml.AliasToken) for t in yaml.scan(content))
        if aliases > 40:
            raise GraphError('Слишком много YAML-ссылок.')
        data = yaml.safe_load(content)
    except (yaml.YAMLError, RecursionError) as exc:
        raise GraphError('Некорректный YAML. Проверьте синтаксис Compose.') from exc
    if not isinstance(data, dict) or not isinstance(data.get('services'), dict):
        raise GraphError('В файле должен быть раздел services.')
    services = data['services']
    if not 1 <= len(services) <= MAX_SERVICES:
        raise GraphError('Допускается от 1 до 100 сервисов.')
    if any(not isinstance(name, str) or not SERVICE.fullmatch(name) or not isinstance(cfg, dict)
           for name, cfg in services.items()):
        raise GraphError('Некорректное имя или описание сервиса.')
    nodes, links, warnings = [], [], []
    for name, cfg in services.items():
        image = cfg.get('image') or ('локальная сборка' if 'build' in cfg else 'не указан')
        if not isinstance(image,str): image='не указан'
        ports = cfg.get('ports') or []
        if not isinstance(ports, list):
            ports = []
        port_labels = []
        for port in ports[:20]:
            if isinstance(port, (str, int, float)):
                port_labels.append(str(port)[:80])
            elif isinstance(port, dict):
                target = port.get('target', '?')
                published = port.get('published', '')
                protocol = port.get('protocol', 'tcp')
                port_labels.append(f'{published}:{target}/{protocol}'[:80])
        nodes.append({'id': name, 'name': name, 'image': str(image)[:200],
                      'ports': port_labels, 'healthcheck': bool(cfg.get('healthcheck')),
                      'x': 0, 'y': 0, 'z': 0})
        dep = cfg.get('depends_on') or []
        candidates = []
        if isinstance(dep, dict):
            for target, details in dep.items():
                cond = details.get('condition', 'service_started') if isinstance(details, dict) else 'service_started'
                candidates.append((target, 'depends_on', str(cond)[:64]))
        elif isinstance(dep, list):
            candidates.extend((v, 'depends_on', 'service_started') for v in dep)
        for link in cfg.get('links') or [] if isinstance(cfg.get('links'), list) else []:
            if isinstance(link, str):
                candidates.append((link.split(':', 1)[0], 'links', 'явная связь'))
        network = cfg.get('network_mode', '')
        if isinstance(network, str) and network.startswith('service:'):
            candidates.append((network.split(':', 1)[1], 'network_mode', 'общее сетевое пространство'))
        seen = set()
        for target, kind, condition in candidates:
            if not isinstance(target, str):
                continue
            if target not in services:
                warnings.append(f'{name}: зависимость {target[:80]} отсутствует в файле.')
                continue
            if target == name:
                warnings.append(f'{name}: самоссылка пропущена.')
                continue
            if target not in seen:
                links.append({'source': name, 'target': target, 'kind': 'declared',
                              'relation': kind, 'condition': condition})
                seen.add(target)
    if len(links) > MAX_EDGES:
        raise GraphError('Слишком много связей (максимум 500).')
    layout(nodes, links)
    if cyclic_nodes(links):
        warnings.append('Обнаружен цикл зависимостей. Анализ учитывает посещённые узлы.')
    return {'nodes': nodes, 'edges': links, 'warnings': warnings[:30]}


def cyclic_nodes(edges: list[dict]) -> set[str]:
    adjacency = defaultdict(list)
    for e in edges: adjacency[e['source']].append(e['target'])
    visiting, visited, cycles = set(), set(), set()
    def dfs(node):
        if node in visiting:
            cycles.add(node); return
        if node in visited: return
        visiting.add(node)
        for target in adjacency[node]: dfs(target)
        visiting.remove(node); visited.add(node)
    for n in list(adjacency): dfs(n)
    return cycles


def layout(nodes: list[dict], edges: list[dict]):
    # Layer dependency sinks below callers; cycles remain at a neutral layer.
    outgoing = defaultdict(set)
    for e in edges: outgoing[e['source']].add(e['target'])
    depth = {n['id']: 0 for n in nodes}
    for _ in range(len(nodes)):
        changed = False
        for n in nodes:
            key = n['id']
            if outgoing[key]:
                new = min(5, max(depth[target] for target in outgoing[key]) + 1)
                if new != depth[key]: depth[key] = new; changed = True
        if not changed: break
    layers = defaultdict(list)
    for n in sorted(nodes, key=lambda n: n['id']): layers[depth[n['id']]].append(n)
    mid = (max(layers) + min(layers)) / 2
    for d, group in layers.items():
        for i, n in enumerate(group):
            n['x'] = (i - (len(group)-1)/2) * 240
            n['y'] = (mid-d)*150
            n['z'] = (i % 2 - .5)*110 + (d % 3 - 1)*65


def apply_edits(original: dict, positions: dict, manual: list) -> dict:
    import copy
    result = copy.deepcopy(original)
    ids = {n['id'] for n in result['nodes']}
    for n in result['nodes']:
        if n['id'] in positions:
            pos = positions[n['id']]
            if not isinstance(pos, dict): raise GraphError('Некорректная позиция.')
            for axis in ('x', 'y', 'z'):
                if axis in pos:
                    v = pos[axis]
                    if isinstance(v, bool) or not isinstance(v, (int, float)) or not isfinite(v) or abs(v) > 100_000:
                        raise GraphError('Некорректная позиция узла.')
                    n[axis] = round(v, 2)
    result['edges'] = [e for e in result['edges'] if e['kind'] != 'manual']
    pairs = {(e['source'],e['target']) for e in result['edges']}
    if len(manual)+len(pairs) > MAX_EDGES: raise GraphError('Слишком много связей.')
    for e in manual:
        if not isinstance(e, dict): raise GraphError('Некорректная связь.')
        s,t = e.get('source'), e.get('target')
        if not isinstance(s,str) or not isinstance(t,str) or s not in ids or t not in ids or s == t:
            raise GraphError('Связь должна соединять разные существующие сервисы.')
        if (s,t) not in pairs:
            result['edges'].append({'source':s,'target':t,'kind':'manual','relation':'manual',
                                    'condition':'добавлена пользователем'})
            pairs.add((s,t))
    return result


def impact(graph: dict, failed: str) -> dict:
    ids = {n['id'] for n in graph['nodes']}
    if failed not in ids: raise GraphError('Сервис не найден.')
    reverse = defaultdict(list)
    for e in graph['edges']: reverse[e['target']].append(e['source'])
    queue, distance = deque([failed]), {failed:0}
    while queue:
        node = queue.popleft()
        for dependent in sorted(reverse[node]):
            if dependent not in distance:
                distance[dependent] = distance[node] + 1
                queue.append(dependent)
    return {'root': failed, 'affected': [{'id': n, 'depth': d} for n,d in distance.items() if n != failed],
            'note': 'Потенциальное влияние по объявленным и ручным связям; не прогноз реального отказа.'}


def diff(old: dict, new: dict) -> dict:
    a,b = ({n['id']:n for n in g['nodes']} for g in (old,new))
    edges = lambda g: {(e['source'],e['target'],e['kind']) for e in g['edges']}
    old_edges,new_edges = edges(old),edges(new)
    return {'added_nodes':sorted(set(b)-set(a)), 'removed_nodes':sorted(set(a)-set(b)),
            'changed_nodes':sorted(k for k in set(a)&set(b) if any(a[k].get(field)!=b[k].get(field) for field in ('image','ports','healthcheck','x','y','z'))),
            'added_edges':[{'source':s,'target':t,'kind':k} for s,t,k in sorted(new_edges-old_edges)],
            'removed_edges':[{'source':s,'target':t,'kind':k} for s,t,k in sorted(old_edges-new_edges)]}

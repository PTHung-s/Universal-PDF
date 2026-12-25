"""Bounded page evidence. No question, selection or model output goes into the cache."""
import re
import unicodedata


def terms(text):
    folded = unicodedata.normalize('NFD', text.casefold().replace('đ', 'd'))
    return set(re.findall(r'\w+', ''.join(c for c in folded if not unicodedata.combining(c))))


def chunks(blocks):
    remaining = 48000
    items = []
    for block in blocks:
        text = block['text'].strip()[:remaining]
        if not text:
            continue
        box = [round(v, 2) for v in block['bbox']]
        while text:
            end = 900
            if len(text) > end:
                end = text.rfind(' ', 450, end) + 1 or end
            items.append([block['element_id'], box, text[:end]])
            remaining -= len(text[:end])
            if not remaining or len(items) >= 1000:
                return items
            text = text[end:]
    return items


def excerpt(row, query, limit):
    items = row['chunks']
    def score(index):
        return -len(query & terms(items[index][2]))

    chosen = []
    remaining = limit
    for index in sorted(range(len(items)), key=score) if query else range(len(items)):
        identifier, box, text = items[index]
        prefix = f'{identifier} {box} '
        if remaining <= len(prefix):
            break
        line = (prefix + text)[:remaining]
        chosen.append((index, line, box))
        remaining -= len(line) + 1
    chosen.sort()
    return {'page': row['page'], 'source': row['source'], 'text': '\n'.join(line for _, line, _ in chosen),
            'boxes': [box for _, _, box in chosen]}


def select(rows, question='', selection=''):
    query = terms(question) | terms(selection[:3000])
    limit = min(6000, 18000 // len(rows))
    return [excerpt(row, query, limit) for row in rows]

"""Static English reading views for the release's own small Markdown subset."""
from pathlib import Path
import re
from dataset import ROOT, esc
from identity import MARK, fonts

PAGES={'REPORT.md':'report.html','DATA.md':'data.html','METHODOLOGY.md':'methodology.html',
       'SOURCES.md':'sources.html','strict/METHOD.md':'strict/method.html','APPENDIX.md':'appendix.html'}
TOKEN=re.compile(r'`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)')

def dest(link):
    if link.startswith('https://'):return link
    if '#' in link:
        page,fragment=link.split('#',1)
        return dest(page)+'#'+fragment
    if link.startswith('../'):return '../'+PAGES.get(link[3:],link[3:])
    return PAGES.get(link,link)

def inline(text):
    parts=[];pos=0
    for m in TOKEN.finditer(text):
        parts.append(esc(text[pos:m.start()]))
        code,bold,label,link=m.groups()
        if code:
            if re.fullmatch('[a-f0-9]{64}',code):
                # Full reference file hashes remain in the source register.
                parts.append('<a href="SOURCES.md"><code>'+code[:12]+'…</code></a>')
            else:parts.append('<code>'+esc(code)+'</code>')
        if bold:parts.append('<strong>'+inline(bold)+'</strong>')
        if label:
            assert not link.startswith(('/','http:','javascript:','data:'))
            if label.lower()=='strict addendum':label='historical exit analysis'
            parts.append('<a href="'+esc(dest(link))+'">'+inline(label)+'</a>')
        pos=m.end()
    parts.append(esc(text[pos:]))
    return ''.join(parts)

def graphic(base,path,label):
    name=Path(path).name
    assert path=='charts/'+name
    variants=[]
    for typ,flavor in [('wide',path),('compact','charts/mobile/'+name)]:
        raw=(base/flavor).read_text(encoding='utf-8')
        prefix=typ+name[:2]+'-'
        raw=raw.replace('aria-labelledby="name detail"',f'aria-labelledby="{prefix}name {prefix}detail"')
        for ident in ('name','detail'):
            raw=raw.replace('id="'+ident+'"','id="'+prefix+ident+'"')
        variants.append(f'<span class="{typ}">'+raw+'</span>')
    return '<figure><a href="'+path+'" aria-label="'+esc(label)+'">' + ''.join(variants) + '</a></figure>'

def table(lines):
    cells=lambda line:[x.strip() for x in line.strip('|').split('|')]
    headings=cells(lines[0])
    align=cells(lines[1])
    assert len(headings)==len(align)
    cls='words' if all(':' not in v for v in align) else 'figures'
    def cell(text,i,header=False):
        elem='th' if header else 'td'
        meta='scope="col"' if header else 'data-label="'+esc(headings[i])+'"'
        kind='number' if align[i].endswith(':') else 'text'
        return f'<{elem} {meta} class="{kind}">'+inline(text)+f'</{elem}>'
    def row(vals,header=False):
        assert len(vals)==len(headings),vals
        return '<tr>'+''.join(cell(t,i,header) for i,t in enumerate(vals))+'</tr>'
    return '<div class="scroll"><table class="'+cls+'"><thead>'+row(headings,True)+'</thead><tbody>'+''.join(row(cells(l)) for l in lines[2:])+'</tbody></table></div>'

def markdown(body,base):
    body=body.replace(' / [Dune guide](DASHBOARD.md)','')
    body=body.replace('[Dune guide](DASHBOARD.md) / ','')
    lines=body.splitlines();i=0;out=[];nav=[]
    while i<len(lines):
        line=lines[i].rstrip();i+=1
        if not line:continue
        if line.startswith('#'):
            level=len(line)-len(line.lstrip('#'))
            title=line[level:].strip()
            # Keep the direct link from Exit feasibility stable across edits.
            tag='dealer-economics' if title=='Dealer Economics' else 's'+str(i)
            if level==2 and (section:=re.match(r'^A\.(\d+) ',title)):
                tag='a'+section[1]
            if level==2:nav.append(f'<a href="#{tag}">'+inline(title)+'</a>')
            out.append(f'<h{level} id="{tag}">'+inline(title)+f'</h{level}>')
        elif line.startswith('```'):
            code=[]
            while i<len(lines) and lines[i]!='```':
                code.append(lines[i]);i+=1
            assert i<len(lines)
            i+=1
            out.append('<pre><code>'+esc('\n'.join(code))+'</code></pre>')
        elif line.startswith('|'):
            start=i-1
            while i<len(lines) and lines[i].startswith('|'):i+=1
            out.append(table(lines[start:i]))
        elif line.startswith('!['):
            m=re.fullmatch(r'!\[(.+)\]\((.+)\)',line)
            out.append(graphic(base,m[2],m[1]))
        elif line.startswith('- ') or re.match(r'\d+\. ',line):
            num=not line.startswith('- ')
            tag='ol' if num else 'ul'
            pat=r'^\d+\. ' if num else r'^- '
            seq=re.match(r'^(\d+)\.',line)
            attr=f' start="{seq[1]}"' if num else ''
            items=[]; i-=1
            while i<len(lines) and re.match(pat,lines[i]):
                items.append('<li>'+inline(re.sub(pat,'',lines[i]))+'</li>');i+=1
            out.append('<'+tag+attr+'>'+''.join(items)+'</'+tag+'>')
        else:
            out.append('<p>'+inline(line)+'</p>')
    if nav:
        first=next(j for j,t in enumerate(out) if t.startswith('<h2'))
        out.insert(first,'<details><summary>Contents</summary><nav>'+''.join(nav)+'</nav></details>')
    return '\n'.join(out)

def render(d):
    common=(ROOT/'src/identity.css').read_text(encoding='utf-8')
    reader=(ROOT/'src/reader.css').read_text(encoding='utf-8')
    template=(ROOT/'src/dashboard.html').read_text(encoding='utf-8')
    toggle=template[template.index('<button id="theme"'):template.index('</button>')+9]
    for name,file in PAGES.items():
        doc=(d.out/name).read_text(encoding='utf-8')
        depth='../' if '/' in name else ''
        title=esc(doc.splitlines()[0][2:])
        page=markdown(doc,d.out)
        links=''.join(f'<a href="{depth}{url}">{label}</a>' for label,url in [
            ('Report','report.html'),('Appendix A','appendix.html'),('Methods','methodology.html'),('Data','data.html'),
            ('Historical exit analysis','strict/method.html'),('Sources','sources.html')] if url!=file)
        d.save(file,f"""<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self' file:; img-src 'self' file:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<title>{title}</title>
<link rel="icon" href="{depth}assets/icon.svg">
<style>{fonts(False,depth)}{common}{reader}</style>
</head>
<body>
<header class="frame"><div class="mast rule"><a href="{depth}index.html" class="brand">{MARK}Unborrow</a>
<div class="brandnav"><a href="{depth}index.html">Dashboard</a>{toggle}</div></div></header>
<main class="frame"><article>
{page}
</article></main>
<footer class="frame toprule spread"><div class="links">{links}</div><a href="{Path(name).name}">Markdown</a></footer>
<script>
document.getElementById('theme').onclick=function(){{
 const root=document.documentElement;
 const dark=root.dataset.theme==='dark';
 root.dataset.theme=dark?'light':'dark';
 this.setAttribute('aria-label',dark?'Switch to dark theme':'Switch to light theme');
}};
</script>
</body></html>""")

if __name__=='__main__':
    from dataset import Study
    render(Study())

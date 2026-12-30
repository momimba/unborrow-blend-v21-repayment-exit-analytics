"""Static local assets from the pinned Unborrow release. No runtime requests."""
from base64 import b64encode
from dataset import ROOT

# Original WOFF2 binaries are distributed unchanged, with the SIL OFL in assets/fonts.
FACES=(
    ('Overused Grotesk','OverusedGrotesk-Light',300,'size-adjust:94%'),
    ('Overused Grotesk','OverusedGrotesk-Regular',400,'size-adjust:94%'),
    ('Overused Grotesk','OverusedGrotesk-Medium',500,'size-adjust:94%'),
    ('LT Superior Mono','LTSuperiorMono-Regular',400,'ascent-override:80%;descent-override:20%'),
)
def uri(name,mime):
    return 'data:'+mime+';base64,'+b64encode((ROOT/'assets'/name).read_bytes()).decode('ascii')

def fonts(inline=True,prefix=''):
    code=''
    for family,file,weight,metrics in FACES:
        rel='fonts/'+file+'.woff2'
        src=uri(rel,'font/woff2') if inline else prefix+'assets/'+rel
        code+=f"@font-face{{font-family:'{family}';src:url('{src}') format('woff2');font-style:normal;font-weight:{weight};font-display:block;{metrics}}}\n"
    return code

# The research mark is the one used in docs/assets/market-fit.svg.
MARK='<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 3.5 H7.6 V15.9 H14.5 L10.9 20.5 H5.2 Q3 20.5 3 18.3 Z"/><path d="M16.4 3.5 H21 V18.3 Q21 20.5 18.8 20.5 H13.9 L16.4 17.3 Z"/></svg>'
def brand(s):
    return (s.replace('__FONTS__',fonts()).replace('__MARK__',MARK)
            .replace('__ICON__',uri('icon.svg','image/svg+xml'))
            .replace('__PALETTE__',(ROOT/'src/identity.css').read_text(encoding='utf-8')))

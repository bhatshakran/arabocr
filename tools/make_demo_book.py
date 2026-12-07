#!/usr/bin/env python3
"""Create an original demonstration pack with known word geometry, not cloud OCR output.
Optional development-only dependencies: Pillow (RAQM) and reportlab.
No font files or third-party textbooks are distributed with the demo.
"""
from pathlib import Path
import argparse
import tempfile
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from book_publisher import export_pack, publish

WORDS = [
    ("دُودَةٌ", "worm", "دُودَة", "دِيدَان", "د و د"),
    ("شِبْلٌ", "lion cub", "شِبْل", "أَشْبَال", "ش ب ل"),
    ("تَاجٌ", "crown", "تَاج", "تِيجَان", "ت و ج"),
    ("بَيْتٌ", "house", "بَيْت", "بُيُوت", "ب ي ت"),
    ("خَرِيطَةٌ", "map", "خَرِيطَة", "خَرَائِط", "خ ر ط"),
    ("تُوتٌ", "mulberry", "تُوت", "", ""),
    ("كِتَابٌ", "book", "كِتَاب", "كُتُب", "ك ت ب"),
    ("حَدِيقَةٌ", "garden", "حَدِيقَة", "حَدَائِق", "ح د ق"),
    ("طَالِبٌ", "student", "طَالِب", "طُلَّاب", "ط ل ب"),
    ("لُغَةٌ", "language", "لُغَة", "لُغَات", "ل غ و"),
    ("يَكْتُبُ", "he writes", "كَتَبَ", "", "ك ت ب"),
    ("يَتَعَلَّمُ", "he learns", "تَعَلَّمَ", "", "ع ل م"),
]

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--arabic-font",required=True);p.add_argument("--latin-font",required=True)
    p.add_argument("--library",type=Path,required=True)
    args=p.parse_args()
    W,H=1240,1754
    arabic=ImageFont.truetype(args.arabic_font,102)
    latin=ImageFont.truetype(args.latin_font,37)
    small=ImageFont.truetype(args.latin_font,24)
    maps={}; vocabulary=[]
    with tempfile.TemporaryDirectory() as td:
        pdf=Path(td)/"mutalaah-arabic-practice.pdf"
        c=canvas.Canvas(str(pdf),pagesize=(595.276,841.89))
        c.setTitle("Mutalaah — Arabic practice sample")
        for pn in (1,2):
            img=Image.new("RGB",(W,H),"#fbfaf6");d=ImageDraw.Draw(img)
            d.text((76,68),"MUTALAAH / PRACTICE",font=small,fill="#345b48")
            d.text((76,126),"Arabic vocabulary",font=latin,fill="#162b22")
            d.line((76,207,W-76,207),fill="#b7c4b8",width=2)
            d.text((76,235),"Tap a word to study its meaning.",font=small,fill="#56645b")
            page_words=[]
            # Include every heading/footer token and each word's actual drawn ink bounds.
            def token(text,x,y,font,anchor=None,direction=None,fill="#192e25",word_id=None,draw=True):
                kw={"font":font}
                if anchor:kw["anchor"]=anchor
                if direction:kw["direction"]=direction
                bbox=d.textbbox((x,y),text,**kw)
                if draw:d.text((x,y),text,fill=fill,**kw)
                l,t,r,b=bbox
                pad=5;l=max(0,l-pad);t=max(0,t-pad);r=min(W,r+pad);b=min(H,b+pad)
                page_words.append({"id":word_id or f"p{pn}-{len(page_words)+1}","text":text,"confidence":None,"polygon":[{"x":l/W,"y":t/H},{"x":r/W,"y":t/H},{"x":r/W,"y":b/H},{"x":l/W,"y":b/H}]})
            for line,x,y,font in [("MUTALAAH / PRACTICE",76,68,small),("Arabic vocabulary",76,126,latin),("Tap a word to study its meaning.",76,235,small)]:
                dx=x
                for w in line.split(" "):
                    if any(ch.isalnum() for ch in w):token(w,dx,y,font,draw=False)
                    dx+=d.textlength(w+" ",font=font)
            for i,(word,meaning,lemma,plural,root) in enumerate(WORDS[(pn-1)*6:pn*6]):
                row,col=divmod(i,2)
                left=76+col*557;top=330+row*405
                d.rounded_rectangle((left,top,left+531,top+360),radius=18,fill="#ffffff",outline="#ccd3c8",width=2)
                token(word,left+265,top+150,arabic,anchor="mm",direction="rtl",word_id=f"demo-{pn}-{i+1}")
                # Small English hint, each word also has its own geometry.
                total=d.textlength(meaning,font=small);dx=left+265-total/2
                for t in meaning.split():
                    token(t,dx,top+274,small,fill="#56645b");dx+=d.textlength(t+" ",font=small)
                morph={"root":root}
                if plural:morph["plural"]=plural
                if word=="يَكْتُبُ":morph.update(past="كَتَبَ",present="يَكْتُبُ",imperative="اُكْتُبْ",verbalNoun="كِتَابَة")
                if word=="يَتَعَلَّمُ":morph.update(past="تَعَلَّمَ",present="يَتَعَلَّمُ",imperative="تَعَلَّمْ",verbalNoun="تَعَلُّم")
                vocabulary.append({"word":word,"vocalizedForm":word,"lemma":lemma,"language":"Arabic","meaning":meaning,"translation":meaning,"targetLanguage":"English","partOfSpeech":"verb" if word.startswith("يَ") else "noun","arabicMorphology":morph,"source":"Prepared sample vocabulary"})
            token(str(pn),W/2,H-86,small,anchor="mm",fill="#56645b")
            c.drawImage(ImageReader(img),0,0,width=595.276,height=841.89)
            c.showPage()
            maps[pn]={"page":pn,"words":page_words}
        c.save()
        out=Path(td)/"demo.mutalaah"
        export_pack(pdf,out,maps,book_id="arabic-practice-demo",title="Arabic vocabulary · Practice sample",author="Mutalaah",version="1.0.0",vocabulary=vocabulary,demo=True)
        print(publish(out,args.library))
if __name__=="__main__":main()

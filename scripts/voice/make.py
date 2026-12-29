"""Makes the Tamil and Telugu voice clips in public/transport/voice, which the parent portal joins to sentences (src/parent/clips.ts).

Needed only when the words below change. Nothing here runs on a server or on a phone.
  pip install 'coqui-tts[codec]' torch torchaudio, and ffmpeg
  Models: https://github.com/AI4Bharat/Indic-TTS/releases/tag/v1-checkpoints-release (ta.zip and te.zip, unpacked into one folder)
  python scripts/voice/make.py <that folder> ta && python scripts/voice/make.py <that folder> te
After a change, raise VOICE in src/parent/clips.ts: phones keep the old files for good.
"""
import json, os, subprocess, sys
import numpy as np

TA_UNITS = ['', 'ஒன்று', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது', 'பத்து', 'பதினொன்று', 'பன்னிரண்டு', 'பதின்மூன்று', 'பதினான்கு', 'பதினைந்து', 'பதினாறு', 'பதினேழு', 'பதினெட்டு', 'பத்தொன்பது']
TA_TENS = {20: ('இருபது', 'இருபத்து'), 30: ('முப்பது', 'முப்பத்து'), 40: ('நாற்பது', 'நாற்பத்து'), 50: ('ஐம்பது', 'ஐம்பத்து'), 60: ('அறுபது', 'அறுபத்து'), 70: ('எழுபது', 'எழுபத்து'), 80: ('எண்பது', 'எண்பத்து'), 90: ('தொண்ணூறு', 'தொண்ணூற்று')}
TE_UNITS = ['', 'ఒకటి', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది', 'పది', 'పదకొండు', 'పన్నెండు', 'పదమూడు', 'పద్నాలుగు', 'పదిహేను', 'పదహారు', 'పదిహేడు', 'పద్దెనిమిది', 'పంతొమ్మిది']
TE_TENS = {20: 'ఇరవై', 30: 'ముప్పై', 40: 'నలభై', 50: 'యాభై', 60: 'అరవై', 70: 'డెబ్భై', 80: 'ఎనభై', 90: 'తొంభై'}


def ta(n):
    if n == 100: return 'நூறு'
    if n < 20: return TA_UNITS[n]
    whole, joined = TA_TENS[n // 10 * 10]
    return f'{joined} {TA_UNITS[n % 10]}' if n % 10 else whole


def te(n):
    if n == 100: return 'వంద'
    if n < 20: return TE_UNITS[n]
    return f'{TE_TENS[n // 10 * 10]} {TE_UNITS[n % 10]}'.strip()


# Minutes as people say them. Above 20 they are rounded to five: the sentence says "about".
MINUTES = [*range(1, 21), *range(25, 61, 5)]
TA_SAID = dict(zip(MINUTES, 'ஒரு ரெண்டு மூணு நாலு அஞ்சு ஆறு ஏழு எட்டு ஒன்பது பத்து பதினொரு பன்னெண்டு பதிமூணு பதினாலு பதினஞ்சு பதினாறு பதினேழு பதினெட்டு பத்தொன்பது இருபது இருபத்தஞ்சு முப்பது முப்பத்தஞ்சு நாப்பது நாப்பத்தஞ்சு அம்பது அம்பத்தஞ்சு அறுபது'.split()))
LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
WORDS = {
    'ta': {
        'example': 'அறிவிப்புகள் ஆன் ஆயிடுச்சு. பஸ் பத்தின அறிவிப்பு இப்படித்தான் இருக்கும்.', 'school-bus': 'உங்க ஸ்கூல் பஸ்', 'bus': 'பஸ்',
        'very-near': 'உங்க ஸ்டாப்புக்கு ரொம்ப பக்கத்துல வந்துடுச்சு.', 'ready': 'ரெடியா இருங்க.', 'held-up': 'வழியில லேட் ஆகுது.', 'reached': 'உங்க ஸ்டாப்புக்கு வந்துடுச்சு.', 'departed': 'உங்க ஸ்டாப்ல இருந்து கிளம்பிடுச்சு.',
        'started': 'கிளம்பிடுச்சு.', 'at-school': 'ஸ்கூலுக்கு வந்துடுச்சு.', 'finished': 'டிரிப் முடிச்சுடுச்சு.', 'n-hour': 'உங்க ஸ்டாப்புக்கு வர ஒரு மணி நேரத்துக்கு மேல ஆகும்.', 't-hour': 'ஒரு மணி நேரத்துக்கு மேல லேட்டா வருது.', 'd0': 'பூஜ்யம்',
        **{f'n{n}': f"இன்னும் {'' if n == 1 else 'ஒரு '}{TA_SAID[n]} நிமிஷத்துல உங்க ஸ்டாப்புக்கு வந்துடும்." for n in MINUTES}, **{f't{n}': f'கிட்டத்தட்ட {TA_SAID[n]} நிமிஷம் லேட்டா வருது.' for n in MINUTES},
        **{f'b{n}': f'பஸ் {ta(n)}' for n in range(1, 101)}, **{f'd{n}': ta(n) for n in range(1, 10)},
        **dict(zip([f'l{c}' for c in LETTERS], 'ஏ பி சி டி ஈ எஃப் ஜி எச் ஐ ஜே கே எல் எம் என் ஓ பி கியூ ஆர் எஸ் டி யூ வி டபிள்யூ எக்ஸ் ஒய் இசட்'.split())),
    },
    'te': {
        'example': 'అనౌన్స్ మెంట్లు ఆన్ అయ్యాయి. బస్ గురించి ఇలా చెబుతాం.', 'school-bus': 'మీ స్కూల్ బస్', 'bus': 'బస్',
        'very-near': 'మీ స్టాప్ కి చాలా దగ్గరలో ఉంది.', 'ready': 'రెడీగా ఉండండి.', 'held-up': 'దారిలో లేట్ అవుతోంది.', 'reached': 'మీ స్టాప్ కి వచ్చేసింది.', 'departed': 'మీ స్టాప్ నుంచి బయలుదేరింది.',
        'started': 'బయలుదేరింది.', 'at-school': 'స్కూల్ కి చేరుకుంది.', 'finished': 'ట్రిప్ పూర్తయింది.', 'n-hour': 'మీ స్టాప్ కి రావడానికి గంటకు పైగా పడుతుంది.', 't-hour': 'గంటకు పైగా లేట్ గా వస్తోంది.', 'd0': 'సున్నా',
        **{f'n{n}': 'ఇంకో నిమిషంలో మీ స్టాప్ కి వచ్చేస్తుంది.' if n == 1 else f'ఇంకో {te(n)} నిమిషాల్లో మీ స్టాప్ కి వచ్చేస్తుంది.' for n in MINUTES}, **{f't{n}': f"సుమారు {'ఒక నిమిషం' if n == 1 else te(n) + ' నిమిషాలు'} లేట్ గా వస్తోంది." for n in MINUTES},
        **{f'b{n}': f'బస్ {te(n)}' for n in range(1, 101)}, **{f'd{n}': te(n) for n in range(1, 10)},
        **dict(zip([f'l{c}' for c in LETTERS], 'ఏ బి సి డి ఈ ఎఫ్ జి హెచ్ ఐ జే కే ఎల్ ఎం ఎన్ ఓ పి క్యూ ఆర్ ఎస్ టి యూ వి డబ్ల్యూ ఎక్స్ వై జెడ్'.split())),
    },
}
RATE = 22050


def tidy(wave):
    """Without the silence around it, equally loud, with soft edges, so that clips join without a click or a long gap."""
    w = np.asarray(wave, dtype=np.float32); step = RATE // 100
    loud = np.sqrt(np.convolve(w ** 2, np.ones(step) / step, 'same')); on = np.nonzero(loud > max(loud.max() * .012, 1e-4))[0]
    w = w[max(0, on[0] - step * 4):on[-1] + step * 4]
    voiced = w[np.abs(w) > np.abs(w).max() * .05]; w = w * min(.12 / np.sqrt(np.mean(voiced ** 2)), .95 / np.abs(w).max())
    edge = np.linspace(0, 1, step); w[:step] *= edge; w[-step:] *= edge[::-1]
    return w


def chime():
    """The two soft tones before each announcement."""
    out = np.zeros(int(RATE * .75))
    for at, f in ((0, 659.3), (int(RATE * .14), 880)):
        t = np.arange(int(RATE * .6)) / RATE; tone = (np.sin(2 * np.pi * f * t) + .25 * np.sin(4 * np.pi * f * t)) * np.exp(-t * 7) * np.minimum(t / .008, 1) * .16
        out[at:at + len(tone)] += tone
    return out


def write(wave, path):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '40k', '-map_metadata', '-1', path], input=np.asarray(wave).astype('<f4').tobytes(), check=True)


def main(models, l, only):
    import torch
    from TTS.utils.synthesizer import Synthesizer
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    d = os.path.join(models, l, 'fastpitch'); c = json.load(open(f'{d}/config.json')); c['speakers_file'] = c['model_args']['speakers_file'] = f'{d}/speakers.pth'
    json.dump(c, open(f'{d}/local.json', 'w'))
    voice = Synthesizer(tts_checkpoint=f'{d}/best_model.pth', tts_config_path=f'{d}/local.json', tts_speakers_file=f'{d}/speakers.pth', vocoder_checkpoint=f'{models}/{l}/hifigan/best_model.pth', vocoder_config=f'{models}/{l}/hifigan/config.json', use_cuda=False)
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/transport/voice')
    for who in ('female', 'male'):
        out = f'{root}/{l}-{who}'; os.makedirs(out, exist_ok=True); write(chime(), f'{root}/chime.mp3')
        for name, text in WORDS[l].items():
            if only and name not in only: continue
            single = len(name) == 2 and name[0] in 'dl'     # letters and digits on their own need time
            voice.tts_model.length_scale = (1.7 if name[0] == 'l' else 1.2) if single else 1.05
            w = tidy(voice.tts(text if text.endswith('.') else text + ('.' if single else ','), speaker_name=who)); write(w, f'{out}/{name}.mp3')
            print(l, who, name, round(len(w) / RATE, 2), flush=True)


if __name__ == '__main__': main(sys.argv[1], sys.argv[2], sys.argv[3:])

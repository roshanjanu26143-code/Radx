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


def ta_minutes(n):
    word = 'ஒரு' if n == 1 else 'பதினொரு' if n == 11 else ta(n)
    if n > 20 and n % 10 == 1: word = f'{TA_TENS[n // 10 * 10][1]} ஒரு'
    return f'{word} நிமிடம்'


def te_minutes(n):
    if n == 1: return 'ఒక నిమిషం'
    return f"{TE_TENS[n // 10 * 10]} ఒక్క నిమిషాలు" if n > 20 and n % 10 == 1 else f'{te(n)} నిమిషాలు'


LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
WORDS = {
    'ta': {
        'example': 'அறிவிப்புகள் இயக்கப்பட்டுள்ளன. பஸ் பற்றிய அறிவிப்பு இப்படித்தான் ஒலிக்கும்.',
        'school-bus': 'உங்கள் பள்ளி பஸ்', 'bus': 'பஸ்',
        'near': 'உங்கள் நிறுத்தத்திற்கு வந்து சேர இன்னும் சுமார்', 'very-near': 'உங்கள் நிறுத்தத்திற்கு மிக அருகில் வந்துவிட்டது.', 'about': 'இன்னும் சுமார்', 'ready': 'தயாராக இருங்கள்.',
        'held-up': 'வழியில் தாமதமாகிறது.', 'reached': 'உங்கள் நிறுத்தத்திற்கு வந்துவிட்டது.', 'departed': 'உங்கள் நிறுத்தத்திலிருந்து புறப்பட்டது.',
        'started': 'புறப்பட்டது.', 'at-school': 'பள்ளியை அடைந்தது.', 'finished': 'பயணத்தை முடித்தது.',
        'late-by': 'சுமார்', 'late': 'தாமதமாக வருகிறது.', 'hour': 'ஒரு மணி நேரத்திற்கு மேல்', 'd0': 'பூஜ்யம்',
        **{f'b{n}': f'பஸ் {ta(n)}' for n in range(1, 101)}, **{f'm{n}': ta_minutes(n) for n in range(1, 61)}, **{f'd{n}': ta(n) for n in range(1, 10)},
        **dict(zip([f'l{c}' for c in LETTERS], 'ஏ பி சி டி ஈ எஃப் ஜி எச் ஐ ஜே கே எல் எம் என் ஓ பி கியூ ஆர் எஸ் டி யூ வி டபிள்யூ எக்ஸ் ஒய் இசட்'.split())),
    },
    'te': {
        'example': 'ప్రకటనలు ఆన్ చేయబడ్డాయి. బస్ గురించిన ప్రకటన ఇలా వినిపిస్తుంది.',
        'school-bus': 'మీ స్కూల్ బస్', 'bus': 'బస్',
        'near': 'మీ స్టాప్ కు చేరడానికి ఇంకా సుమారు', 'very-near': 'మీ స్టాప్ కు చాలా దగ్గరికి వచ్చింది.', 'about': 'ఇంకా సుమారు', 'ready': 'సిద్ధంగా ఉండండి.',
        'held-up': 'దారిలో ఆలస్యమవుతోంది.', 'reached': 'మీ స్టాప్ కు చేరుకుంది.', 'departed': 'మీ స్టాప్ నుండి బయలుదేరింది.',
        'started': 'బయలుదేరింది.', 'at-school': 'స్కూల్ కు చేరుకుంది.', 'finished': 'ట్రిప్ పూర్తయింది.',
        'late-by': 'సుమారు', 'late': 'ఆలస్యంగా వస్తోంది.', 'hour': 'ఒక గంట కంటే ఎక్కువ', 'd0': 'సున్నా',
        **{f'b{n}': f'బస్ {te(n)}' for n in range(1, 101)}, **{f'm{n}': te_minutes(n) for n in range(1, 61)}, **{f'd{n}': te(n) for n in range(1, 10)},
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


def main(models, l, only):
    import torch
    from TTS.utils.synthesizer import Synthesizer
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    d = os.path.join(models, l, 'fastpitch'); c = json.load(open(f'{d}/config.json')); c['speakers_file'] = c['model_args']['speakers_file'] = f'{d}/speakers.pth'
    json.dump(c, open(f'{d}/local.json', 'w'))
    voice = Synthesizer(tts_checkpoint=f'{d}/best_model.pth', tts_config_path=f'{d}/local.json', tts_speakers_file=f'{d}/speakers.pth', vocoder_checkpoint=f'{models}/{l}/hifigan/best_model.pth', vocoder_config=f'{models}/{l}/hifigan/config.json', use_cuda=False)
    out = os.path.join(os.path.dirname(__file__), '../../public/transport/voice', l); os.makedirs(out, exist_ok=True)
    for name, text in WORDS[l].items():
        if only and name not in only: continue
        end = '' if text.endswith('.') else ',' if name in ('near', 'about', 'late-by', 'bus', 'school-bus') or name[0] == 'b' else '.'
        voice.tts_model.length_scale = 1.7 if name[0] == 'l' and len(name) == 2 else 1.2 if name[0] == 'd' and len(name) == 2 else 1.05     # single letters and digits need time
        w = tidy(voice.tts(text + end, speaker_name='female'))
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '40k', '-map_metadata', '-1', f'{out}/{name}.mp3'], input=w.astype('<f4').tobytes(), check=True)
        print(l, name, round(len(w) / RATE, 2), flush=True)


if __name__ == '__main__': main(sys.argv[1], sys.argv[2], sys.argv[3:])

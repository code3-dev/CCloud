import test from 'node:test';
import assert from 'node:assert/strict';
import {
  castList,
  originalTitleFor,
  parseDescription,
  persianTitleFor,
  releaseDateFor,
  synopsisFor,
} from '../src/data/description';

// Verbatim نمونه from the live API (movie 36049, "The Hotline").
const MOVIE = `نام اصلی:     The Hotline

امتیاز فیلم:  6.8/ 10

نام پارسی:      خط ویژه

ژانر : مستند , کوتاه

سال تولید : 2026
    
محصول :     آمریکا

زبان :   انگلیسی

رده سنی : 16

کارگردان :    Ricki Stern  , Jesse Sweet

ستارگان:   Ricki Stern  , Jesse Sweet

فرمت:  mkv 

کیفیت :  720-------1080

حجم:      324 + 668 مگابایت 


خلاصه داستان : 

داستان یک خط تماس اورژانسی برای کسانی که پیش از مصرف قرص و مواد و اوردوز، به آن زنگ می‌زنند و داوطلبان باید تمام تلاش خود را بکنند که آن‌ها را منصرف کنند.


زیرنویس چسبیده پارسی`;

// Verbatim sample from the live API (series "The Altruists").
const SERIES = `نام اصلی سریال :     The Altruists

امتیاز سریال : 6.5/10

نام پارسی سریال :      نوع‌ دوستان

ژانر : جنایی , عاشقانه

تاریخ انتشار: 2026

محصول کشور:  آمریکا 

زبان: انگلیسی

پخش از شبکه:  Netflix

رده سنی:  16

کارگردان:      Graham Moore

بازیگران:   Julia Garner ,  Anthony Boyle  , Eugene Young

فرمت:  mkv

کیفیت 480------720-----1080

حجم:   کیفیت 480 (250 مگابایت )

کیفیت 720 (691 مگابایت )

کیفیت 1080 (1.1 گیگابایت )


خلاصه سریال : 

داستان، رابطه عاشقانه پرتنش سم بنکمن-فرید، یکی از بنیان‌گذاران صرافی اف‌تی‌ایکس، و نامزدش کارولین الیسون را دنبال می‌کند.

وضعیت سریال: درحال پخش`;

test('movie sheet: the synopsis is only the story, not the metadata block', () => {
  const text = synopsisFor(MOVIE);
  assert.ok(text.startsWith('داستان یک خط تماس اورژانسی'));
  assert.ok(text.endsWith('منصرف کنند.'));
  assert.equal(text.indexOf('نام اصلی'), -1);
  assert.equal(text.indexOf('امتیاز فیلم'), -1);
  assert.equal(text.indexOf('زیرنویس چسبیده'), -1);
});

test('movie sheet: fields are extracted for the Details card', () => {
  const parsed = parseDescription(MOVIE);
  assert.equal(parsed.originalTitle, 'The Hotline');
  assert.equal(parsed.persianTitle, 'خط ویژه');
  assert.equal(parsed.director, 'Ricki Stern , Jesse Sweet');
  assert.equal(parsed.language, 'انگلیسی');
  assert.equal(parsed.releaseDate, '2026');
  assert.equal(parsed.ageRating, '16');
  assert.equal(parsed.status, '');
  assert.ok(parsed.structured);
});

test('series sheet: the synopsis stops at the next label', () => {
  const parsed = parseDescription(SERIES);
  assert.ok(parsed.synopsis.startsWith('داستان، رابطه عاشقانه'));
  assert.ok(parsed.synopsis.endsWith('دنبال می‌کند.'));
  assert.equal(parsed.synopsis.indexOf('وضعیت سریال'), -1);
  assert.equal(parsed.status, 'درحال پخش');
  assert.equal(parsed.network, 'Netflix');
  assert.equal(parsed.persianTitle, 'نوع‌ دوستان');
  assert.equal(parsed.originalTitle, 'The Altruists');
});

test('quality lines inside the size list do not replace the real quality row', () => {
  const parsed = parseDescription(SERIES);
  assert.equal(parsed.episodeCount, '');
  // The cast row keeps the whole list even though the size block repeats کیفیت.
  assert.ok(parsed.cast.indexOf('Julia Garner') >= 0);
});

test('older sheet that only carries نام فیلم still yields the Persian title', () => {
  const older = `نام اصلی:       The Floaters

امتیاز فیلم :  5.0 از 10

نام فیلم:       ول‌ چرخ‌ ها 

خلاصه داستان:

«شناورها» داستان نومی را دنبال می‌کند.
`;
  const parsed = parseDescription(older);
  assert.equal(parsed.persianTitle, '');
  assert.equal(persianTitleFor(parsed, 'The Floaters'), 'ول‌ چرخ‌ ها');
  assert.equal(parsed.synopsis, '«شناورها» داستان نومی را دنبال می‌کند.');
});

test('a title sheet without a story label falls back to the whole text', () => {
  const announcement = 'سلام و عرض آدب: نسخه جدید برنامه ارائه شد.';
  assert.equal(synopsisFor(announcement), announcement);
  assert.equal(parseDescription(announcement).structured, false);
});

test('helpers keep the catalogue title and year from duplicating rows', () => {
  const parsed = parseDescription(MOVIE);
  assert.equal(originalTitleFor(parsed, 'The Hotline'), '');
  assert.equal(persianTitleFor(parsed, 'The Hotline'), 'خط ویژه');
  assert.equal(releaseDateFor(parsed, 2026), '');
  assert.equal(releaseDateFor(parsed, 0), '2026');
});

test('cast lists are de-duplicated and separated with Persian commas', () => {
  const parsed = parseDescription(
    'کارگردان: Someone\n\nبازیگران: A, B، C , A\n\nخلاصه داستان:\nیک داستان.'
  );
  assert.equal(castList(parsed), 'A، B، C');
});

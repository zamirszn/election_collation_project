-- The parties on a Nigerian ballot.
--
-- This is INEC's complete register of registered political parties — twenty-two of them, in
-- alphabetical order by acronym. Acronyms and full names are INEC's own rendering, taken from their
-- live register of political parties (https://inecnigeria.org/parties). A few spellings differ from
-- what the press uses, and INEC's is the one that matters when a sheet is reconciled:
--
--   * `A`   is Accord, not "Accord Party"
--   * `AA`  is Action Alliance, `AAC` is the separate African Action Congress, and `APP` is a third
--           party again (Action Peoples Party) — A/AA/AAC/APP/APC are five different parties whose
--           acronyms differ by a letter, and they cause more transcription errors than anything else
--           on the sheet
--   * `ADP` is Action *Democratic* Party; sources that print "African Democratic Party" are wrong,
--           and ADC (African Democratic Congress) is a different party again
--   * `APM` is Allied (not "Advanced") Peoples Movement
--   * `YPP` is Young Progressives Party, which is not the same party as `YP`, the Youth Party
--
-- The Bayelsa ward workbooks predate most of these registrations and carry only the fifteen parties
-- they were printed with; the other seven were added as INEC registered them. Neither direction is a
-- problem: a workbook with fewer columns than the register imports as-is, and a workbook column that
-- is *not* in this register is refused rather than silently having its votes dropped — check which
-- party it is and add it here before importing that file.
--
-- About `color`: no Nigerian party publishes a formal hex palette. The first fifteen are the
-- dominant non-white colours sampled from each party's own logo as published on INEC's register, so
-- they match the artwork rather than a brand spec. The seven added later are **provisional** —
-- chosen to be distinguishable from everything above rather than sampled from artwork that was to
-- hand — and should be replaced if the real logos ever are. Either way, colour never carries meaning
-- on its own: four of these (A, NRM, APGA, SDP) are bright yellows and golds that nearly disappear
-- as a bar on a white background, which is why the chart components put a hairline stroke on every
-- bar and print the acronym beside the swatch.
--
-- `logo_url` is deliberately not touched here. Logos are uploaded through the admin Parties page
-- into the public `party-logos` bucket rather than committed to the repository — the party marks are
-- third-party trademarks, the repo is public, and the app's own upload form warns "Only upload logos
-- you have permission to use". Re-running this file therefore updates names and colours without
-- wiping a logo an admin has already set.

insert into parties (acronym, name, color) values
  -- The fifteen the Bayelsa workbooks were printed with, in the sheets' own column order.
  ('A',    'Accord',                          '#E0CF33'),
  ('AA',   'Action Alliance',                 '#0692DA'),
  ('ADC',  'African Democratic Congress',     '#069808'),
  ('ADP',  'Action Democratic Party',         '#E22807'),
  ('APM',  'Allied Peoples Movement',         '#1676BF'),
  ('APGA', 'All Progressives Grand Alliance', '#FDF204'),
  ('APC',  'All Progressives Congress',       '#53A035'),
  ('NRM',  'National Rescue Movement',        '#EBB905'),
  ('PRP',  'Peoples Redemption Party',        '#F74903'),
  ('LP',   'Labour Party',                    '#D60804'),
  ('NNPP', 'New Nigeria Peoples Party',       '#029242'),
  ('PDP',  'Peoples Democratic Party',        '#039051'),
  ('SDP',  'Social Democratic Party',         '#F69005'),
  ('YPP',  'Young Progressives Party',        '#D52A29'),
  ('ZLP',  'Zenith Labour Party',             '#59A824'),
  -- Registered later, so absent from those sheets. Provisional colours; see the header.
  ('AAC',  'African Action Congress',         '#7B3FA0'),
  ('APP',  'Action Peoples Party',            '#0E7C7B'),
  ('BP',   'Boot Party',                      '#6B4A2F'),
  ('DLA',  'Democratic Leadership Alliance',  '#C2185B'),
  ('NDC',  'Nigeria Democratic Congress',     '#1F3A93'),
  ('NDP',  'National Democratic Party',       '#808000'),
  ('YP',   'Youth Party',                     '#546E7A')
on conflict (acronym) do update
  set name = excluded.name,
      color = excluded.color;

-- Counted rather than merely listed: the register is the one thing here a reader can check against
-- INEC in a browser, so the run states the total it produced.
select count(*) as parties,
       string_agg(acronym, ' ' order by acronym) as register
from parties;

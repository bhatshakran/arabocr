CaptionReader+ Arabic-ready test pack
=====================================

ARABIC-FIRST TEST
-----------------
PDF:
  the_quiet_garden_arabic.pdf

Media:
  the_quiet_garden_english_narration.mp4

Subtitles:
  the_quiet_garden_arabic.srt

Languages:
  PDF: Arabic
  Narration: English
  Captions: Arabic
  Suggested dictionary translation: English

Recommended app settings:
  Document language: Arabic
  Translation language: English
  Text direction: Automatic
  Word extraction: PDF text, then OCR fallback
  OCR language: Arabic + English (ara+eng)

Test sequence:
  1. Select the Arabic PDF, English narration video, and Arabic SRT.
  2. Start the reading session.
  3. Verify that the subtitle badge reads "AR · RTL" and that captions are right-aligned.
  4. Scroll through all three pages while the narration continues.
  5. Turn on Word lookup.
  6. Tap words on page 3, such as يَكْتُبُ, كِتَابٌ, قِرَاءَةٌ, or حَدِيقَةٌ.
  7. Verify that the lookup card is RTL and shows lemma/root/morphology rather than English suffix forms.
  8. Save the word, open My Dictionary, and search both with and without harakat.
  9. Change Word extraction to "OCR every tap" and tap the word again to test Arabic OCR.

Arabic subtitle cue timings:
  1. 00:00:00,800 --> 00:00:06,758
     فِي كُلِّ صَبَاحٍ، كَانَتْ مِيرَا تَفْتَحُ الْبَوَّابَةَ الْخَشَبِيَّةَ الْقَدِيمَةَ وَتَمْشِي إِلَى الْحَدِيقَةِ الْهَادِئَةِ.

  2. 00:00:07,308 --> 00:00:12,926
     كَانَتْ تَحْمِلُ دَفْتَرًا صَغِيرًا لِأَنَّهَا كَانَتْ تُحِبُّ أَنْ تُسَجِّلَ التَّغَيُّرَاتِ الَّتِي تُلَاحِظُهَا.

  3. 00:00:13,476 --> 00:00:17,679
     فِي يَوْمِ الِاثْنَيْنِ، تَفَتَّحَتْ أَوَّلُ زَهْرَةِ يَاسَمِينٍ قُرْبَ الْجِدَارِ.

  4. 00:00:18,229 --> 00:00:23,027
     وَفِي يَوْمِ الثُّلَاثَاءِ، بَدَأَ عُصْفُورَانِ فِي بِنَاءِ عُشٍّ فَوْقَ النَّافِذَةِ.

  5. 00:00:23,577 --> 00:00:30,235
     وَبِحُلُولِ يَوْمِ الْأَرْبِعَاءِ، مَلَأَ الْمَطَرُ الْوِعَاءَ الْحَجَرِيَّ، وَاسْتَرَاحَتْ بِجَانِبِهِ فَرَاشَةٌ زَرْقَاءُ زَاهِيَةٌ.

  6. 00:00:30,785 --> 00:00:37,636
     فَهِمَتْ مِيرَا أَنَّ الْحَدِيقَةَ لَمْ تَكُنْ سَاكِنَةً حَقًّا؛ بَلْ كَانَتْ تَتَغَيَّرُ بِطُرُقٍ صَغِيرَةٍ كُلَّ يَوْمٍ.

  7. 00:00:38,186 --> 00:00:46,015
     وَكَتَبَتْ سَطْرًا أَخِيرًا: عِنْدَمَا نُبْطِئُ وَنَنْتَبِهُ، تَمْتَلِئُ الْأَمَاكِنُ الْعَادِيَّةُ بِالْقِصَصِ.


IMAGE-ONLY ARABIC OCR TEST
--------------------------
PDF:
  arabic_ocr_scan_test.pdf

This one-page PDF contains only a raster image; it has no searchable text layer.

Recommended settings:
  Document language: Arabic
  Word extraction: OCR every tap
  OCR language: Arabic + English (ara+eng)

Tap the center of a large word such as:
  كتاب   حديقة   طالب   قراءة   لغة   يكتب

The app uses automatic page segmentation and keeps the OCR word bounding boxes so the tapped word can be selected.


SECONDARY ENGLISH/HINDI TEST
----------------------------
PDF:
  the_quiet_garden_english.pdf

Media:
  the_quiet_garden_english_narration.mp4

Subtitles:
  the_quiet_garden_hindi.srt

This secondary set verifies that the Arabic-first changes do not break English PDF lookup or Hindi subtitle rendering.

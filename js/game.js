/**
 * WortCoach — Kelime Oyunları & Testler Motoru (GameService v2.8.8)
 * 7 Güçlü Oyun Modu:
 * 1. ARTICLE (Artikel Testi - der · die · das)
 * 2. VERB (Fiil Testi - Partizip II & Zamanlar)
 * 3. NOUN (İsim Testi - Çoğullar & Anlam)
 * 4. ADJECTIVE (Sıfat Testi - Komparativ & Sıfatlar)
 * 5. PHRASE (Kalıp Testi - Deyimler & Kalıplar)
 * 6. REFLEXIV_TRENNBAR (Ayrılabilen / Dönüşlü / Beide Fiil Testi)
 * 7. MIXED (Karma Test - Tüm Konular)
 * + CABLE_MATCH (Kablo ile Anlam Eşleştirme)
 * + Zamanla Yarış (Timer Mode) & Puanlama / Combo Sistemi
 */

class WordGameService {
  constructor() {
    this.currentGameType = null;
    this.questions = [];
    this.currentIndex = 0;
    this.score = { correct: 0, wrong: 0, streak: 0, maxStreak: 0, points: 0 };
    this.durationSeconds = 0; // 0: Süresiz, 30, 60, 120, 180
    this.remainingSeconds = 0;
    this.isAnswerRevealed = false;
    this.selectedOptionIndex = null;
    this.questionStartTime = Date.now();
    this.poolCards = [];
  }

  setDuration(seconds = 0) {
    this.durationSeconds = Number(seconds) || 0;
    this.remainingSeconds = this.durationSeconds;
  }

  async initPool(selectedDeckIds = null) {
    let userCards = [];
    try {
      if (typeof window !== 'undefined' && window.wmDB) {
        userCards = await window.wmDB.getAllCards();
      }
    } catch (_) {}

    // Kullanıcı bir veya birden fazla deste seçtiyse filtrele
    const isFiltered = Array.isArray(selectedDeckIds) && selectedDeckIds.length > 0 && !selectedDeckIds.includes('all');
    if (isFiltered) {
      const selectedIdSet = new Set(selectedDeckIds.map((id) => String(id).trim()));
      userCards = userCards.filter((c) => selectedIdSet.has(String(c.deckId).trim()));
    }

    // Küratörlü hazır destelerden kelime havuzunu zenginleştir
    const hasRichCurated = typeof window !== 'undefined' && Array.isArray(window.CURATED_CEFR_PACKS) && window.CURATED_CEFR_PACKS[0] && Array.isArray(window.CURATED_CEFR_PACKS[0].cards);
    if ((!isFiltered || userCards.length < 10) && typeof window !== 'undefined' && !hasRichCurated && window.WortCoachLoader && typeof window.WortCoachLoader.ensureCuratedPacks === 'function') {
      await window.WortCoachLoader.ensureCuratedPacks().catch(() => {});
    }

    const curatedCards = [];
    if (typeof window !== 'undefined' && Array.isArray(window.CURATED_CEFR_PACKS)) {
      window.CURATED_CEFR_PACKS.forEach((pack, pIdx) => {
        if (Array.isArray(pack.cards)) {
          pack.cards.forEach((c, cIdx) => {
            curatedCards.push({
              ...c,
              id: 950000 + (pIdx * 100) + cIdx
            });
          });
        }
      });
    }

    const dictSource = (typeof window !== 'undefined' && (window.VERIFIED_CORE_VOCABULARY || window.OFFLINE_DICTIONARY)) || {};
    const dictCards = Object.values(dictSource).map((item, idx) => ({
      id: 800000 + idx,
      germanWord: item.germanWord,
      partOfSpeech: item.partOfSpeech || 'OTHER',
      article: item.partOfSpeech === 'NOUN' ? (item.article || (typeof window !== 'undefined' && window.GermanNounHelper ? window.GermanNounHelper.analyze(item.germanWord).article : '')) : '',
      pluralForm: item.pluralForm || '',
      meaningsTr: item.meaningsTr || '',
      meaningsEn: item.meaningsEn || '',
      exampleSentence: Array.isArray(item.examples) ? item.examples[0] : (item.exampleSentence || ''),
      praesens: item.praesens || '',
      praeteritum: item.praeteritum || '',
      partizipZwei: item.partizipZwei || '',
      hilfsverb: item.hilfsverb || 'hat',
      isSeparable: Boolean(item.isSeparable),
      isReflexive: Boolean(item.isReflexive)
    }));

    const seen = new Set();
    const combined = [];

    // 1. Kullanıcı kartlarını öncelikli ekle
    for (const c of userCards) {
      const key = (c.germanWord || '').trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        combined.push(c);
      }
    }

    // 2. Deste filtrelenmemişse veya kullanıcı kartı azsa hazır küratörlü ve sözlük kartlarını da ekle
    if (!isFiltered || combined.length < 10) {
      for (const c of [...curatedCards, ...dictCards]) {
        const key = (c.germanWord || '').trim().toLowerCase();
        if (key && !seen.has(key)) {
          seen.add(key);
          combined.push(c);
        }
      }
    }

    this.poolCards = combined;
    return this.poolCards;
  }

  // --- KABLO İLE ANLAM EŞLEŞTİRME OYUNU TUR ÜRETİCİSİ ---
  generateCableMatchRound(count = 5) {
    const eligible = this.poolCards.filter((c) => {
      const hasMeaning = Boolean((c.meaningsTr || c.meaningsEn || '').trim());
      return c.germanWord && hasMeaning;
    });

    if (eligible.length < count) {
      const extras = (this.poolCards.length ? this.poolCards : []).filter((c) => c.germanWord && (c.meaningsTr || c.meaningsEn));
      for (const ex of extras) {
        if (!eligible.some((e) => (e.germanWord || '').toLowerCase() === (ex.germanWord || '').toLowerCase())) {
          eligible.push(ex);
          if (eligible.length >= count) break;
        }
      }
    }
    const shuffled = [...eligible].sort(() => 0.5 - Math.random()).slice(0, count);

    // Sol Sütun: Almanca Kelimeler / Quiz Ön Yüzleri
    const leftItems = shuffled.map((c, idx) => {
      const isQuiz = (c.partOfSpeech || '').toUpperCase() === 'QUIZ' || Boolean(c.isQuizCard);
      const isNoun = !isQuiz && (c.partOfSpeech || '').toUpperCase() === 'NOUN';
      const cleanW = (c.germanWord || '').replace(/^(der|die|das)\s+/i, '').trim();
      const display = isNoun && c.article
        ? `${c.article} ${cleanW.charAt(0).toUpperCase() + cleanW.slice(1)}`
        : c.germanWord;
      const fullTr = (c.meaningsTr || c.meaningsEn || '').trim();
      const rawTr = isQuiz ? fullTr : fullTr.split(/[,;\n]/)[0].trim();
      return {
        id: `left-${idx}`,
        cardId: c.id || idx,
        germanWord: c.germanWord,
        display,
        meaningTr: rawTr
      };
    });

    // Sağ Sütun: Türkçe Anlamlar (Karıştırılmış)
    const rightItems = [...leftItems]
      .sort(() => 0.5 - Math.random())
      .map((item, idx) => ({
        id: `right-${idx}`,
        cardId: item.cardId,
        display: item.meaningTr
      }));

    const wireColors = [
      '#EC4899', // 1. Neon Pembe
      '#38BDF8', // 2. Elektrik Gökyüzü Mavisi
      '#10B981', // 3. Canlı Zümrüt Yeşili
      '#F59E0B', // 4. Sıcak Amber Altın
      '#A855F7'  // 5. Büyülü Menekşe Moru
    ];

    return {
      leftItems,
      rightItems,
      wireColors,
      totalPairs: leftItems.length
    };
  }

  /**
   * KESİN TÜR FİLTRELEMESİ:
   * Kullanıcının isteği: Bir oyunda asla o türe ait olmayan kartlar sorulamaz.
   * Örneğin Artikel testinde sadece İSİMLER (der/die/das),
   * Fiil testinde sadece FİİLLER,
   * Ayrılabilen & Dönüşlü testinde sadece FİİLLER sorulur.
   */
  filterEligibleCards(gameType) {
    const normType = String(gameType || "MIXED").trim().toUpperCase();
    const cards = this.poolCards;
    switch (normType) {
      case 'ARTICLE':
        return cards.filter((c) => {
          const isNoun = (c.partOfSpeech || '').toUpperCase() === 'NOUN';
          const art = (c.article || '').trim().toLowerCase();
          return isNoun && ['der', 'die', 'das'].includes(art);
        });

      case 'VERB':
        return cards.filter((c) => {
          const isVerb = (c.partOfSpeech || '').toUpperCase() === 'VERB';
          return isVerb || Boolean(c.partizipZwei) || Boolean(c.praeteritum);
        });

      case 'NOUN':
        return cards.filter((c) => {
          return (c.partOfSpeech || '').toUpperCase() === 'NOUN' && Boolean(this._resolvePluralForCard(c));
        });

      case 'ADJECTIVE':
        return cards.filter((c) => {
          const pos = (c.partOfSpeech || '').toUpperCase();
          return pos === 'ADJECTIVE' || pos === 'ADJ';
        });

      case 'PHRASE':
        return cards.filter((c) => {
          const pos = (c.partOfSpeech || '').toUpperCase();
          const hasSpace = (c.germanWord || '').trim().includes(' ');
          return pos === 'PHRASE' || pos === 'OTHER' || hasSpace;
        });

      case 'REFLEXIV_TRENNBAR':
        return cards.filter((c) => {
          const isVerb = (c.partOfSpeech || '').toUpperCase() === 'VERB';
          return isVerb || Boolean(c.partizipZwei);
        });

      case 'MIXED':
      default:
        return cards.filter((c) => Boolean(c.meaningsTr || c.meaningsEn));
    }
  }

  startNewGame(gameType, maxQuestions = 15) {
    const normType = String(gameType || "MIXED").trim().toUpperCase();
    this.currentGameType = normType;
    this.score = { correct: 0, wrong: 0, streak: 0, maxStreak: 0, points: 0 };
    this.currentIndex = 0;
    this.isAnswerRevealed = false;
    this.selectedOptionIndex = null;
    this.questionStartTime = Date.now();
    this.remainingSeconds = this.durationSeconds;

    let eligible = this.filterEligibleCards(normType);

    // Güvenlik Kalkanı: Eğer seçili destede bu türe ait yeterli kart yoksa,
    // ASLA yanlış türden kart sorma! Küratörlü kütüphaneden sadece o türe uygun kartları tamamla.
    if (eligible.length < 5) {
      const allSources = [];
      if (typeof window !== 'undefined' && Array.isArray(window.CURATED_CEFR_PACKS)) {
        window.CURATED_CEFR_PACKS.forEach((p) => {
          if (Array.isArray(p.cards)) allSources.push(...p.cards);
        });
      }
      const extraMatching = allSources.filter((c) => {
        if (normType === 'ARTICLE') {
          return (c.partOfSpeech || '').toUpperCase() === 'NOUN' && ['der', 'die', 'das'].includes((c.article || '').toLowerCase());
        }
        if (normType === 'VERB' || normType === 'REFLEXIV_TRENNBAR') {
          return (c.partOfSpeech || '').toUpperCase() === 'VERB';
        }
        if (normType === 'NOUN') {
          return (c.partOfSpeech || '').toUpperCase() === 'NOUN' && Boolean(this._resolvePluralForCard(c));
        }
        if (normType === 'ADJECTIVE') {
          const pos = (c.partOfSpeech || '').toUpperCase();
          return pos === 'ADJECTIVE' || pos === 'ADJ';
        }
        if (normType === 'PHRASE') {
          return (c.partOfSpeech || '').toUpperCase() === 'PHRASE' || (c.germanWord || '').includes(' ');
        }
        return Boolean(c.meaningsTr);
      });

      const seen = new Set(eligible.map((c) => (c.germanWord || '').toLowerCase()));
      for (const extra of extraMatching) {
        const k = (extra.germanWord || '').toLowerCase();
        if (k && !seen.has(k)) {
          seen.add(k);
          eligible.push(extra);
          if (eligible.length >= 20) break;
        }
      }
    }

    this.questions = this.generateQuestions(eligible, normType, maxQuestions);
    return this.questions;
  }

  generateQuestions(eligibleCards, gameType, maxQuestions = 15) {
    const normType = String(gameType || "MIXED").trim().toUpperCase();
    const shuffled = [...eligibleCards].sort(() => 0.5 - Math.random()).slice(0, maxQuestions);
    const questions = [];

    for (const card of shuffled) {
      let q = null;
      switch (normType) {
        case 'ARTICLE':
          q = this.generateArticleQuestion(card);
          break;
        case 'VERB':
          q = this.generateVerbQuestion(card);
          break;
        case 'NOUN':
          q = this.generateNounQuestion(card);
          break;
        case 'ADJECTIVE':
          q = this.generateMeaningQuestion(card, 'Bu sıfatın Türkçe karşılığı nedir?');
          break;
        case 'PHRASE':
          q = this.generatePhraseQuestion(card);
          break;
        case 'REFLEXIV_TRENNBAR':
          q = this.generateReflexivTrennbarQuestion(card);
          break;
        case 'MIXED':
        default:
          q = this.generateMixedQuestion(card);
          break;
      }
      if (q) questions.push(q);
    }

    return questions;
  }

  generateArticleQuestion(card) {
    const cleanWord = (card.germanWord || '')
      .replace(/^(der|die|das)\s+/i, '')
      .trim();
    const capWord = cleanWord ? cleanWord.charAt(0).toUpperCase() + cleanWord.slice(1) : cleanWord;
    const correctArticle = (card.article || 'das').trim().toLowerCase();
    const options = ['der', 'die', 'das'];
    const correctIndex = options.indexOf(correctArticle);

    const pluralInfo = card.pluralForm ? ` • Çoğul: ${card.pluralForm}` : '';
    const explanation = `${correctArticle} ${capWord}${pluralInfo}`;

    return {
      card,
      prompt: 'Doğru artikli seçin',
      subject: capWord,
      subprompt: card.meaningsTr || card.meaningsEn || '',
      options,
      correctIndex: correctIndex >= 0 ? correctIndex : 2,
      explanation,
      audioWord: `${correctArticle} ${capWord}`
    };
  }

  _resolvePluralForCard(card) {
    if (!card) return '';
    const invalidRe = /^(-|—|–|yok|none|n\/a|kein\w*\s*plural|nur\s*singular|sg\.?|singular)$/i;
    const cleanPlural = (raw) => {
      const stripped = String(raw || '').replace(/\([^)]*\)/g, '').trim();
      if (!stripped || invalidRe.test(stripped)) return '';
      return stripped;
    };

    const direct = cleanPlural(card.pluralForm);
    if (direct) return direct;

    const cleanWord = String(card.germanWord || '').replace(/^(der|die|das)\s+/i, '').trim();
    if (cleanWord && typeof window !== 'undefined' && window.DictionaryService && typeof window.DictionaryService.findOfflineEntry === 'function') {
      const entry = window.DictionaryService.findOfflineEntry(cleanWord);
      const fromDict = cleanPlural(entry?.pluralForm);
      if (fromDict) return fromDict;
    }
    return '';
  }

  _resolveVerbForms(card) {
    if (!card || !card.germanWord) return null;
    const raw = String(card.germanWord || '').trim();
    const cleanField = (v) => {
      const s = String(v || '').trim();
      return (!s || s === '-' || s === '—' || s === '–') ? '' : s;
    };

    let praesens = cleanField(card.praesens);
    let praeteritum = cleanField(card.praeteritum);
    let partizipZwei = cleanField(card.partizipZwei);
    let hilfsverb = cleanField(card.hilfsverb);
    let isReflexive = Boolean(card.isReflexive) || /^sich\s+/i.test(raw) || /\s+sich$/i.test(raw);

    if ((!praesens || !praeteritum || !partizipZwei || !hilfsverb) && typeof window !== 'undefined' && window.GermanVerbHelper && typeof window.GermanVerbHelper.conjugate === 'function') {
      const conj = window.GermanVerbHelper.conjugate(raw);
      if (conj) {
        if (!praesens) praesens = cleanField(conj.praesens);
        if (!praeteritum) praeteritum = cleanField(conj.praeteritum);
        if (!partizipZwei) partizipZwei = cleanField(conj.partizipZwei);
        if (!hilfsverb) hilfsverb = cleanField(conj.hilfsverb);
        if (conj.isReflexive) isReflexive = true;
      }
    }

    if (partizipZwei) {
      const auxMatch = partizipZwei.match(/^(hat|ist)\s+(.+)$/i);
      if (auxMatch) {
        if (!hilfsverb) hilfsverb = auxMatch[1].toLowerCase();
        partizipZwei = auxMatch[2].trim();
      }
    }

    if (!hilfsverb) hilfsverb = 'hat';
    if (!praesens && !praeteritum && !partizipZwei) return null;

    return { praesens, praeteritum, partizipZwei, hilfsverb, isReflexive };
  }

  normalizeTypedAnswer(raw, opts = {}) {
    let text = String(raw || '')
      .trim()
      .replace(/[’'`]/g, "'")
      .replace(/[.!?]+$/g, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();

    if (opts.stripDiePrefix) {
      text = text.replace(/^die\s+/, '').trim();
    }
    if (opts.stripSubjectPronoun) {
      text = text.replace(/^(er\/sie\/es|er|sie|es)\s+/, '').trim();
    }
    return text;
  }

  generateVerbQuestion(card) {
    const forms = this._resolveVerbForms(card);
    if (!forms) {
      return this.generateMeaningQuestion(card, 'Bu fiilin Türkçe karşılığı nedir?');
    }

    const buildSimpleTense = (rawForm) => {
      const parts = String(rawForm || '').split(/[,;/|]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) return null;
      const accepted = new Set();
      let display = '';

      for (const part of parts) {
        const clean = part.replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        if (forms.isReflexive) {
          if (/\bsich\b/i.test(clean)) {
            if (!display) display = clean;
            accepted.add(this.normalizeTypedAnswer(clean, { stripSubjectPronoun: true }));
            const withoutSich = clean.replace(/\bsich\b/gi, '').replace(/\s+/g, ' ').trim();
            if (withoutSich) accepted.add(this.normalizeTypedAnswer(withoutSich, { stripSubjectPronoun: true }));
          } else {
            const tokens = clean.split(/\s+/);
            const withSich = tokens.length === 2 ? `${tokens[0]} sich ${tokens[1]}` : `${clean} sich`;
            if (!display) display = withSich;
            accepted.add(this.normalizeTypedAnswer(withSich, { stripSubjectPronoun: true }));
            accepted.add(this.normalizeTypedAnswer(clean, { stripSubjectPronoun: true }));
          }
        } else {
          if (!display) display = clean;
          accepted.add(this.normalizeTypedAnswer(clean, { stripSubjectPronoun: true }));
        }
      }

      if (!display || accepted.size === 0) return null;
      return { display, accepted: [...accepted] };
    };

    const buildPerfekt = () => {
      if (!forms.partizipZwei) return null;
      const auxList = String(forms.hilfsverb || 'hat').split(/[/,|]/).map((a) => a.trim().toLowerCase()).filter(Boolean);
      if (auxList.length === 0) auxList.push('hat');
      const p2List = String(forms.partizipZwei).split(/[,;/|]/).map((s) => s.trim()).filter(Boolean);
      if (p2List.length === 0) return null;

      const accepted = new Set();
      let display = '';

      for (const aux of auxList) {
        for (const p2 of p2List) {
          const p2Clean = p2.replace(/^(hat|ist)\s+/i, '').replace(/\bsich\b/gi, '').replace(/\s+/g, ' ').trim();
          if (!p2Clean) continue;
          const plainPerf = `${aux} ${p2Clean}`;
          if (forms.isReflexive) {
            const reflPerf = `${aux} sich ${p2Clean}`;
            if (!display) display = reflPerf;
            accepted.add(this.normalizeTypedAnswer(reflPerf, { stripSubjectPronoun: true }));
            accepted.add(this.normalizeTypedAnswer(plainPerf, { stripSubjectPronoun: true }));
          } else {
            if (!display) display = plainPerf;
            accepted.add(this.normalizeTypedAnswer(plainPerf, { stripSubjectPronoun: true }));
          }
        }
      }

      if (!display || accepted.size === 0) return null;
      return { display, accepted: [...accepted] };
    };

    const praesensInfo = forms.praesens ? buildSimpleTense(forms.praesens) : null;
    const praeteritumInfo = forms.praeteritum ? buildSimpleTense(forms.praeteritum) : null;
    const perfektInfo = buildPerfekt();

    const summaryParts = [];
    if (praesensInfo) summaryParts.push(`Präsens: ${praesensInfo.display}`);
    if (praeteritumInfo) summaryParts.push(`Präteritum: ${praeteritumInfo.display}`);
    if (perfektInfo) summaryParts.push(`Perfekt: ${perfektInfo.display}`);
    const explanation = summaryParts.join(' • ');

    const candidates = [];
    if (praesensInfo) {
      candidates.push({
        tenseBadge: 'Präsens (er/sie/es)',
        prompt: 'Präsens (er / sie / es) çekimini yazın',
        inputPlaceholder: 'Çekimli fiili yazın (örn: geht, steht auf)...',
        inputHint: 'Özne yazmadan doğrudan çekimli fiili yazabilirsiniz.',
        correctAnswer: praesensInfo.display,
        acceptedAnswers: praesensInfo.accepted
      });
    }
    if (praeteritumInfo) {
      candidates.push({
        tenseBadge: 'Präteritum (er/sie/es)',
        prompt: 'Präteritum (er / sie / es) çekimini yazın',
        inputPlaceholder: 'Geçmiş zaman çekimini yazın (örn: ging, brachte zu)...',
        inputHint: 'Özne yazmadan doğrudan Präteritum halini yazabilirsiniz.',
        correctAnswer: praeteritumInfo.display,
        acceptedAnswers: praeteritumInfo.accepted
      });
    }
    if (perfektInfo) {
      candidates.push({
        tenseBadge: 'Perfekt (Partizip II)',
        prompt: 'Perfekt (hat / ist + Partizip II) halini yazın',
        inputPlaceholder: 'hat / ist + Partizip II (örn: ist gegangen)...',
        inputHint: 'Yardımcı fiil (hat veya ist) ile birlikte yazın.',
        correctAnswer: perfektInfo.display,
        acceptedAnswers: perfektInfo.accepted
      });
    }

    if (candidates.length === 0) {
      return this.generateMeaningQuestion(card, 'Bu fiilin Türkçe karşılığı nedir?');
    }

    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    return {
      card,
      inputType: 'text',
      quizKind: 'VERB_CONJUGATION',
      tenseBadge: picked.tenseBadge,
      prompt: picked.prompt,
      subject: card.germanWord,
      subprompt: card.meaningsTr || card.meaningsEn || '',
      inputPrefix: 'er / sie / es',
      inputPlaceholder: picked.inputPlaceholder,
      inputHint: picked.inputHint,
      correctAnswer: picked.correctAnswer,
      acceptedAnswers: picked.acceptedAnswers,
      normalizeOpts: { stripSubjectPronoun: true },
      explanation,
      audioWord: card.germanWord
    };
  }

  /**
   * YENİ OYUN: REFLEXIV ODER TRENNBAR ODER BEIDE ODER REGULÄR
   * Almanca fiilin ayrılabilen, dönüşlü (sich), her ikisi birden veya normal/ayrılamayan olup olmadığını sorgular.
   */
  generateReflexivTrennbarQuestion(card) {
    const raw = (card.germanWord || '').trim();
    const cleanWord = raw.replace(/^sich\s+/i, '').trim();

    // 1. Dönüşlülük (Reflexiv) Tespiti
    const isReflexive = raw.toLowerCase().startsWith('sich ') ||
      raw.toLowerCase().includes(' sich') ||
      Boolean(card.isReflexive) ||
      (typeof window !== 'undefined' && window.GermanVerbHelper && window.GermanVerbHelper.detectReflexive(raw).isReflexive);

    // 2. Ayrılabilirlik (Trennbar) Tespiti
    let isSeparable = Boolean(card.isSeparable);
    if (!isSeparable && typeof window !== 'undefined' && window.GermanVerbHelper) {
      const splitInfo = window.GermanVerbHelper.splitVerbPrefix(cleanWord);
      isSeparable = Boolean(splitInfo.isSeparable);
    }
    // Bilinen ayrılabilen ön ekler kuralı
    if (!isSeparable) {
      const sepPrefixes = ['ab', 'an', 'auf', 'aus', 'ein', 'mit', 'vor', 'zu', 'nach', 'fern', 'teil', 'statt', 'um', 'zurück', 'weg', 'her', 'hin'];
      const low = cleanWord.toLowerCase();
      for (const p of sepPrefixes) {
        if (low.startsWith(p) && low.length > p.length + 2) {
          isSeparable = true;
          break;
        }
      }
    }

    // 4 Seçenek:
    // 0: Trennbar (Ayrılabilen)
    // 1: Reflexiv (Dönüşlü - sich)
    // 2: Beide (Ayrılabilen & Dönüşlü)
    // 3: Regulär / Untrennbar (Normal)
    const options = [
      'Trennbar (Ayrılabilen)',
      'Reflexiv (Dönüşlü - sich)',
      'Beide (Ayrılabilen & Dönüşlü)',
      'Regulär / Untrennbar (Normal)'
    ];

    let correctIndex = 3; // Regulär varsayılan
    let explanation = '';

    if (isSeparable && isReflexive) {
      correctIndex = 2; // Beide
      explanation = `"${raw}" hem ayrılabilen bir ön eke hem de "sich" dönüşlü zamirine sahiptir. (Örn: Er bereitet sich vor)`;
    } else if (isSeparable) {
      correctIndex = 0; // Trennbar
      explanation = `"${raw}" ayrılabilen (trennbar) bir fiildir. Ön ek cümle sonunda ayrılır. (Örn: Er steht auf)`;
    } else if (isReflexive) {
      correctIndex = 1; // Reflexiv
      explanation = `"${raw}" dönüşlü (reflexiv) bir fiildir ve daima "sich" zamiri ile kullanılır. (Örn: Er freut sich)`;
    } else {
      correctIndex = 3; // Regulär
      explanation = `"${raw}" normal / ayrılamayan düzenli bir fiildir. (Örn: Er lernt / Er versteht)`;
    }

    return {
      card,
      prompt: 'Bu fiilin dilbilgisi türü nedir?',
      subject: raw,
      subprompt: card.meaningsTr || card.meaningsEn || 'Fiil morfolojisini inceleyin',
      options,
      correctIndex,
      explanation,
      audioWord: raw
    };
  }

  generateNounQuestion(card) {
    // Yazarak çoğul (Plural) form sorusu
    const resolvedPlural = this._resolvePluralForCard(card);
    if (resolvedPlural) {
      const cleanWord = String(card.germanWord || '')
        .replace(/^(der|die|das)\s+/i, '')
        .trim();
      const capWord = cleanWord ? cleanWord.charAt(0).toUpperCase() + cleanWord.slice(1) : cleanWord;
      const art = (card.article || '').trim().toLowerCase();
      const singularDisplay = ['der', 'die', 'das'].includes(art) ? `${art} ${capWord}` : capWord;

      const variants = resolvedPlural
        .split(/[,;/|]/)
        .map((v) => v.trim())
        .filter(Boolean);

      const accepted = new Set();
      let canonicalDisplay = '';

      for (const variant of variants) {
        const bare = variant.replace(/^die\s+/i, '').trim();
        if (!bare) continue;
        const capBare = bare.charAt(0).toUpperCase() + bare.slice(1);
        const fullForm = `die ${capBare}`;
        if (!canonicalDisplay) canonicalDisplay = fullForm;
        accepted.add(this.normalizeTypedAnswer(bare, { stripDiePrefix: true }));
      }

      if (canonicalDisplay && accepted.size > 0) {
        return {
          card,
          inputType: 'text',
          quizKind: 'NOUN_PLURAL',
          tenseBadge: 'Plural (Çoğul)',
          prompt: 'Bu ismin çoğul (Plural) halini yazın',
          subject: singularDisplay,
          subprompt: card.meaningsTr || card.meaningsEn || '',
          inputPrefix: 'die',
          inputPlaceholder: 'Çoğul halini yazın (örn: Häuser)...',
          inputHint: '"die" ön eki otomatik kabul edilir; doğrudan çoğul kelimeyi yazabilirsiniz.',
          correctAnswer: canonicalDisplay,
          acceptedAnswers: [...accepted],
          normalizeOpts: { stripDiePrefix: true },
          explanation: `Tekil: ${singularDisplay} • Çoğul: ${canonicalDisplay}`,
          audioWord: singularDisplay
        };
      }
    }

    // Alternatif: Artikel sorusu
    if (card.article && ['der', 'die', 'das'].includes(card.article.toLowerCase())) {
      return this.generateArticleQuestion(card);
    }

    return this.generateMeaningQuestion(card, 'Bu ismin Türkçe karşılığı nedir?');
  }

  generatePhraseQuestion(card) {
    const correctMeaning = (card.meaningsTr || card.meaningsEn || '').split(/[,;]/)[0].trim();
    if (!correctMeaning) return null;

    const otherMeanings = this.poolCards
      .filter((c) => c.id !== card.id)
      .map((c) => (c.meaningsTr || c.meaningsEn || '').split(/[,;]/)[0].trim())
      .filter((m) => m && m.toLowerCase() !== correctMeaning.toLowerCase());

    const uniqueOthers = [...new Set(otherMeanings)].sort(() => 0.5 - Math.random()).slice(0, 3);
    const fallbacks = ['dikkat çekmek', 'önlem almak', 'göz önünde bulundurmak', 'anlamına gelmek'];
    while (uniqueOthers.length < 3 && fallbacks.length > 0) {
      const f = fallbacks.pop();
      if (!uniqueOthers.includes(f) && f !== correctMeaning) uniqueOthers.push(f);
    }

    const options = [...uniqueOthers, correctMeaning].sort(() => 0.5 - Math.random());
    return {
      card,
      prompt: 'Bu kalıbın / deyimin Türkçe karşılığı nedir?',
      subject: card.germanWord,
      subprompt: card.exampleSentence || '',
      options,
      correctIndex: options.indexOf(correctMeaning),
      explanation: card.exampleSentence ? `Örnek: ${card.exampleSentence}` : `Doğru Karşılık: ${correctMeaning}`,
      audioWord: card.germanWord
    };
  }

  generateMeaningQuestion(card, promptText) {
    const isQuiz = (card.partOfSpeech || '').toUpperCase() === 'QUIZ' || Boolean(card.isQuizCard);
    const rawMeaning = (card.meaningsTr || card.meaningsEn || '').trim();
    const correct = isQuiz ? rawMeaning : rawMeaning.split(/[,;]/)[0].trim();
    if (!correct) return null;

    // Quiz kartlarında önce aynı destedeki / quiz türündeki diğer cevapları çeldirici olarak seç
    const sameTypePool = isQuiz
      ? this.poolCards.filter((c) => c.id !== card.id && ((c.partOfSpeech || '').toUpperCase() === 'QUIZ' || Boolean(c.isQuizCard)))
      : [];
    const sourcePool = sameTypePool.length >= 3 ? sameTypePool : this.poolCards.filter((c) => c.id !== card.id);

    const otherMeanings = sourcePool
      .map((c) => {
        const m = (c.meaningsTr || c.meaningsEn || '').trim();
        const cIsQuiz = (c.partOfSpeech || '').toUpperCase() === 'QUIZ' || Boolean(c.isQuizCard);
        return cIsQuiz ? m : m.split(/[,;]/)[0].trim();
      })
      .filter((m) => m && m.toLowerCase() !== correct.toLowerCase());

    const uniqueOthers = [...new Set(otherMeanings)].sort(() => 0.5 - Math.random()).slice(0, 3);
    const fallbacks = ['önemli, mühim', 'hızlı, çabuk', 'faydalı, yararlı', 'birlikte, beraber'];
    while (uniqueOthers.length < 3 && fallbacks.length > 0) {
      const f = fallbacks.pop();
      if (!uniqueOthers.includes(f) && f !== correct) uniqueOthers.push(f);
    }

    const options = [...uniqueOthers, correct].sort(() => 0.5 - Math.random());
    return {
      card,
      prompt: isQuiz ? 'Doğru cevabı seçin' : promptText,
      subject: `${!isQuiz && card.article ? card.article + ' ' : ''}${card.germanWord}`,
      subprompt: card.exampleSentence || '',
      options,
      correctIndex: options.indexOf(correct),
      explanation: isQuiz ? `Doğru Cevap: ${rawMeaning}` : `Doğru Anlam: ${rawMeaning}`,
      audioWord: card.germanWord
    };
  }

  generateMixedQuestion(card) {
    const pos = (card.partOfSpeech || '').toUpperCase();
    if (pos === 'QUIZ' || card.isQuizCard) {
      return this.generateMeaningQuestion(card, 'Doğru cevabı seçin');
    }
    if (pos === 'NOUN' && card.article) {
      return Math.random() > 0.5 ? this.generateArticleQuestion(card) : this.generateNounQuestion(card);
    }
    if (pos === 'VERB') {
      const r = Math.random();
      if (r > 0.6) return this.generateReflexivTrennbarQuestion(card);
      if (r > 0.3 && card.partizipZwei) return this.generateVerbQuestion(card);
    }
    return this.generateMeaningQuestion(card, 'Bu kelimenin Türkçe karşılığı nedir?');
  }

  getCurrentQuestion() {
    return this.questions[this.currentIndex] || null;
  }

  /**
   * Puanlama ve Kombo Mantığı:
   * Temel Puan: 100 Puan
   * Kombo Çarpanı: 1x, 1.3x, 1.6x, 2.0x, 2.5x (5 ve üzeri seride)
   * Hız Bonusu: 3 sn içinde cevaplanırsa +50 puan, 5.5 sn içinde +25 puan
   * Hatalı cevapta: -20 puan (Puan 0'ın altına düşmez), Süre Modunda -3 saniye ceza
   */
  _applyScoreOutcome(currentQ, isCorrect) {
    const elapsedSec = (Date.now() - this.questionStartTime) / 1000;
    const isTyped = currentQ && currentQ.inputType === 'text';
    let gainedPoints = 0;
    let speedBonus = 0;
    let streakMultiplier = 1.0;

    if (isCorrect) {
      this.score.correct++;
      this.score.streak++;
      this.score.maxStreak = Math.max(this.score.maxStreak, this.score.streak);

      // Streak çarpanı
      if (this.score.streak >= 5) streakMultiplier = 2.5;
      else if (this.score.streak >= 4) streakMultiplier = 2.0;
      else if (this.score.streak >= 3) streakMultiplier = 1.6;
      else if (this.score.streak >= 2) streakMultiplier = 1.3;

      // Hız bonusu (yazmalı sorularda yazma süresi payı tanınır)
      const fastLimit = isTyped ? 5.0 : 3.0;
      const midLimit = isTyped ? 8.5 : 5.5;
      if (elapsedSec <= fastLimit) speedBonus = 50;
      else if (elapsedSec <= midLimit) speedBonus = 25;

      gainedPoints = Math.round(100 * streakMultiplier) + speedBonus;
      this.score.points += gainedPoints;
    } else {
      this.score.wrong++;
      this.score.streak = 0;
      this.score.points = Math.max(0, this.score.points - 20);

      // Zaman modunda 3 saniye süre cezası
      if (this.durationSeconds > 0) {
        this.remainingSeconds = Math.max(0, this.remainingSeconds - 3);
      }
    }

    this.saveHighScore(this.currentGameType, this.score.points);

    if (typeof window !== 'undefined' && currentQ.card && currentQ.card.id && window.wmDB && typeof window.wmDB.recordGameResult === 'function') {
      window.wmDB.recordGameResult(currentQ.card.id, isCorrect).catch(() => {});
    }

    // Supabase ELO & Daily Stats Hook
    if (window.wmSocial && window.wmSocial.recordActivity) {
      const isHardWord = !!(currentQ.card && (currentQ.card.srsStage === 0 || (currentQ.card.failCount || 0) > 0));
      window.wmSocial.recordActivity({
        type: this.currentGameType === 'article' ? 'artikel' : 'cloze',
        isCorrect,
        responseTimeMs: Math.round(elapsedSec * 1000),
        comboCount: this.score.streak,
        isHardWord
      });
    }

    return {
      isCorrect,
      correctIndex: currentQ.correctIndex,
      correctAnswer: currentQ.correctAnswer || '',
      explanation: currentQ.explanation,
      streak: this.score.streak,
      maxStreak: this.score.maxStreak,
      points: this.score.points,
      gainedPoints,
      speedBonus,
      streakMultiplier
    };
  }

  submitAnswer(optionIndex) {
    if (this.isAnswerRevealed) return null;

    const currentQ = this.getCurrentQuestion();
    if (!currentQ) return null;

    this.isAnswerRevealed = true;
    this.selectedOptionIndex = optionIndex;
    const isCorrect = optionIndex === currentQ.correctIndex;
    return this._applyScoreOutcome(currentQ, isCorrect);
  }

  submitTextAnswer(rawInput, opts = {}) {
    if (this.isAnswerRevealed) return null;

    const currentQ = this.getCurrentQuestion();
    if (!currentQ) return null;

    const trimmed = String(rawInput || '').trim();
    const forceWrong = Boolean(opts.forceWrong);
    if (!forceWrong && !trimmed) return null;

    this.isAnswerRevealed = true;
    this.selectedOptionIndex = null;

    let isCorrect = false;
    if (!forceWrong) {
      const normalizedUser = this.normalizeTypedAnswer(trimmed, currentQ.normalizeOpts || {});
      const accepted = Array.isArray(currentQ.acceptedAnswers) ? currentQ.acceptedAnswers : [];
      isCorrect = Boolean(normalizedUser) && accepted.includes(normalizedUser);
    }

    const outcome = this._applyScoreOutcome(currentQ, isCorrect);
    return {
      ...outcome,
      userAnswer: trimmed,
      skipped: forceWrong
    };
  }

  nextQuestion() {
    this.currentIndex++;
    this.isAnswerRevealed = false;
    this.selectedOptionIndex = null;
    this.questionStartTime = Date.now();
    return this.getCurrentQuestion();
  }

  isFinished() {
    if (this.durationSeconds > 0 && this.remainingSeconds <= 0) return true;
    return this.currentIndex >= this.questions.length;
  }

  getHighScore(gameType) {
    try {
      return Number(localStorage.getItem(`wortcoach_hs_${gameType}`)) || 0;
    } catch (_) {
      return 0;
    }
  }

  saveHighScore(gameType, score) {
    try {
      const current = this.getHighScore(gameType);
      if (score > current) {
        localStorage.setItem(`wortcoach_hs_${gameType}`, String(score));
        return true; // Yeni rekor
      }
    } catch (_) {}
    return false;
  }
}

window.WordGameService = new WordGameService();

/**
 * i18n contracts. This module is a dependency-free leaf: it imports nothing,
 * so both the UI catalogs and the non-React error/domain modules can share the
 * `ErrorMessageKey` / `RepairCode` unions without creating an import cycle.
 */

export type SupportedLanguage = 'en' | 'es' | 'fr' | 'mg';

export const DEFAULT_LANGUAGE: SupportedLanguage = 'en';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['en', 'es', 'fr', 'mg'];

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly unknown[]).includes(value);
}

/** Stable ids for user-facing error messages, translated at the render site. */
export type ErrorMessageKey =
  | 'generic'
  | 'notValidTake'
  | 'notValidScore'
  | 'notValidMidi'
  | 'midiUnsupported'
  | 'storageFailed'
  | 'storageFull'
  | 'audioUnavailable'
  | 'exportFailed'
  | 'exportCancelled'
  | 'exportEncodingInvalid'
  | 'exportEmpty'
  | 'exportTooLong'
  | 'exportPianoLoading'
  | 'sheetExportFailed'
  | 'importUrlInvalid'
  | 'importUrlOffline'
  | 'importUrlBlocked'
  | 'importUrlTimedOut'
  | 'importUrlFailed'
  | 'shareLinkInvalid'
  | 'shareLinkNewer'
  | 'libraryLinkUnknown'
  | 'libraryLinkOffline';

/** A structured repair record produced by take import, translated for display. */
export type RepairCode =
  | 'takeId'
  | 'title'
  | 'timestamp'
  | 'samplePackVersion'
  | 'tempoDefaulted'
  | 'bpmClamped'
  | 'countInClamped'
  | 'tempoChangesRepaired'
  | 'instrumentDefaulted'
  | 'reverbRoomDropped'
  | 'noteTimingRounded'
  | 'noteIdsAssigned'
  | 'displayReset';

export interface Repair {
  code: RepairCode;
  /** For 'timestamp': the offending field name (createdAt/updatedAt). */
  field?: string;
  /** For 'noteIdsAssigned': how many ids were generated. */
  count?: number;
}

/**
 * One entry per Learn chapter, keyed by chapter id. Declaring the keys here
 * rather than as a `Record<string, string>` is what makes a missing chapter
 * title a compile error in all four locales — the same trick
 * `library.descriptions` uses. Chapters are listed in curriculum order.
 */
export interface LearnChapterMessages {
  // Beginner
  meetTheKeyboard: string;
  musicalAlphabet: string;
  halfStepsWholeSteps: string;
  trebleStaff: string;
  bassAndGrandStaff: string;
  rhythmAndBeat: string;
  firstMelody: string;
  cMajorScale: string;
  triads: string;
  chordsPedalAndHands: string;
  // Intermediate
  howToPractise: string;
  keySignatures: string;
  scalesBeyondC: string;
  minorKeys: string;
  intervals: string;
  inversions: string;
  rhythmBeyondFourFour: string;
  arpeggios: string;
  accompanimentPatterns: string;
  dynamicsAndArticulation: string;
  // Advanced
  seventhChords: string;
  functionalHarmony: string;
  modes: string;
  twoHandIndependence: string;
  ornaments: string;
  sightReading: string;
  playingByEar: string;
  songForm: string;
  leadSheets: string;
  improvising: string;
}

/**
 * The three named parts each level is divided into, so ten chapters read as a
 * journey rather than a list. Same compile-enforced-keys trick as above.
 */
export interface LearnPartMessages {
  // Beginner
  theInstrument: string;
  readingMusic: string;
  playing: string;
  // Intermediate
  gettingSerious: string;
  harmonyBuildingBlocks: string;
  playingWithStyle: string;
  // Advanced
  richerHarmony: string;
  independenceAndControl: string;
  makingItYourOwn: string;
}

/**
 * The full message catalog. Static entries are strings; dynamic entries are
 * typed functions so each locale owns its own interpolation and pluralization.
 * Declaring this as an interface makes every locale object compile-time-checked
 * for completeness and signature match — a missing key fails `tsc`.
 */
export interface Messages {
  workflow: {
    listen: string;
    practiceLeft: string;
    practiceRight: string;
    practiceBoth: string;
    practiceHint: string;
    waitForMe: string;
    keepTime: string;
    keepTimeHint: string;
    returnToPractice: string;
    recording: string;
    clickVolume: string;
    tempoHint: string;
    searchTakes: string;
    noTakesMatch: string;
    clearSearch: string;
    upcoming: string;
    updateAvailable: string;
    availableLessons: (p: { count: number }) => string;
  };
  nav: {
    play: string;
    learn: string;
    library: string;
    takes: string;
    settings: string;
    about: string;
    mainLabel: string;
    nowPlaying: string;
  };
  save: {
    failed: string;
    retry: string;
    saving: string;
    savedLocally: string;
  };
  play: {
    pageLabel: string;
    viewLabel: string;
    notationView: string;
    keyboardView: string;
    /** The view of the take's notes falling onto the keys, as it is named in the switch. */
    fallingView: string;
    fallingLabel: (p: { count: number }) => string;
    fallingEmpty: string;
    fallSpeed: string;
    fallSlower: string;
    fallFaster: string;
    dismiss: string;
    loadingPiano: (p: { percent: number }) => string;
    retryLoadingPiano: string;
    audioUnavailable: string;
    recordingInterrupted: string;
  };
  share: {
    trigger: string;
    menuLabel: string;
    audio: string;
    sheet: string;
    midi: string;
    /** The menu item that opens the link dialog. */
    link: string;
    linkTitle: string;
    linkPreparing: string;
    /** The link field's accessible name. */
    linkField: string;
    linkCopy: string;
    linkCopied: string;
    /** When the clipboard refuses: the link is selected for the keyboard instead. */
    linkCopyManual: string;
    linkShare: string;
    linkSendFile: string;
    /** Under a take's link: what travels, and who can open it. */
    linkPrivacy: string;
    /** Under a Library track's link, which names the piece rather than carrying it. */
    linkLibrary: string;
    /** `characters` comes formatted for the locale. */
    linkLong: (p: { characters: string }) => string;
    linkTooLong: string;
    linkFailed: string;
    linkClose: string;
    /** Names of a MIDI file's two tracks, which a sequencer shows. */
    rightHandTrack: string;
    leftHandTrack: string;
  };
  transport: {
    groupLabel: string;
    returnToStart: string;
    recordActive: string;
    recordInactive: string;
    pause: string;
    resume: string;
    play: string;
    stop: string;
    undoLastPass: string;
    undoPass: string;
    modes: string;
    modesMenu: string;
    recordingMode: string;
    overdub: string;
    replace: string;
    replaceConfirm: string;
    playbackMode: string;
    simple: string;
    trainingLeft: string;
    trainingRight: string;
    trainingBoth: string;
    practiceStyle: string;
    waitingForYou: string;
    countIn: string;
    recording: string;
    emptyHint: string;
    seekPosition: string;
    speed: string;
    /** The speed menu's accessible name, with the speed in use. */
    speedLabel: (p: { percent: number }) => string;
    speedChoice: (p: { percent: number }) => string;
    loopStart: string;
    loopEnd: (p: { from: string }) => string;
    loopClear: (p: { from: string; to: string }) => string;
  };
  /** The card a practice run leaves under the transport, saying how it went. */
  practice: {
    resultsLabel: string;
    dismiss: string;
    /** The headline: the steps (a note or a chord) right first time, of all asked for. */
    rightFirstTime: (p: { good: number; total: number }) => string;
    /** The headline as a share, beside it where there is room. */
    accuracy: (p: { percent: number }) => string;
    wrongKeys: (p: { count: number }) => string;
    /** `wrongKeys` on a phone's line. */
    wrongKeysShort: (p: { count: number }) => string;
    /** Holds Play let through rather than the player. */
    letThrough: (p: { count: number }) => string;
    /** `letThrough` on a phone's line. */
    letThroughShort: (p: { count: number }) => string;
    /** Holds the player took more than two seconds over. */
    slowHolds: (p: { count: number }) => string;
    /** Steps played before the music reached them, so it never stopped. */
    inFlow: (p: { count: number }) => string;
    /** The slowest speed the run went at, when below the take's own. */
    atSpeed: (p: { percent: number }) => string;
    /** The share of a section or a pass right first time, written on its cell. */
    cellShare: (p: { percent: number }) => string;
    /** Names the row of four-bar sections, and the row of passes round a loop. */
    sectionsLabel: string;
    passesLabel: string;
    /** A section's cell, `from` and `to` its first and last bar (the same for one bar). */
    sectionCell: (p: { from: number; to: number; good: number; total: number }) => string;
    /** What tapping a section does, after `sectionCell`. */
    loopSection: (p: { bars: number }) => string;
    passCell: (p: { pass: number; good: number; total: number }) => string;
    /** What a screen reader hears when a result arrives: `facts` comes listed with commas. */
    summaryWait: (p: { facts: string }) => string;
    /** A Keep-time run's headline: the notes played on time, of all it asked for. */
    onTime: (p: { good: number; total: number }) => string;
    /** Notes played in their window, on time or not. */
    hit: (p: { count: number }) => string;
    /** Notes played in their window, before or after their moment. */
    early: (p: { count: number }) => string;
    late: (p: { count: number }) => string;
    /** Notes not played at all. */
    missed: (p: { count: number }) => string;
    /** Keys pressed with no note of theirs near. */
    wrongNotes: (p: { count: number }) => string;
    /** Which way the player pulls the beat, by `ms` on average; a sentence of its own. */
    rushing: (p: { ms: number }) => string;
    dragging: (p: { ms: number }) => string;
    /** `rushing` and `dragging` on a phone's line. */
    rushingShort: string;
    draggingShort: string;
    /**
     * After `dragging`, when every note was late by much the same: more likely
     * the sound reaching the player late, through Bluetooth say, than the player.
     */
    consistentlyLate: string;
    /** `consistentlyLate` on a phone's line. */
    consistentlyLateShort: string;
    /** A section's cell in a Keep-time run, as `sectionCell` is in one that waits. */
    sectionCellKeepTime: (p: { from: number; to: number; good: number; total: number }) => string;
    passCellKeepTime: (p: { pass: number; good: number; total: number }) => string;
    /**
     * What a screen reader hears when a Keep-time result arrives: `facts`
     * listed with commas, then each of `remarks` (the player's timing) as a
     * sentence of its own.
     */
    summaryKeepTime: (p: { facts: string; remarks: readonly string[] }) => string;
    /**
     * A Library track's best result in the way just practised, beside a run
     * that did not set it: the headline share, then the slowest speed the best
     * was played at, `speed` given only when it was not the take's own.
     */
    best: (p: { percent: number; speed?: number }) => string;
    /** The badge on a run that beat the track's best. */
    newBest: string;
    /** What a screen reader hears, after the result, of a run that beat the track's best… */
    newBestSummary: string;
    /** …and of one that did not: the best, `speed` as for `best`. */
    bestSummary: (p: { percent: number; speed?: number }) => string;
    /** A way of practising a track, on its Library chip: the hand, waiting for the player… */
    handLeft: string;
    handRight: string;
    handBoth: string;
    /** …and the hand, keeping time. */
    handLeftInTime: string;
    handRightInTime: string;
    handBothInTime: string;
    /**
     * A Library track's chip: its best in the way practised most recently,
     * `hand` one of the ways above.
     */
    chip: (p: { hand: string; percent: number }) => string;
    /** The chip in words, for a screen reader: the hand, and whether the music kept time. */
    chipDetail: (p: {
      hand: 'left' | 'right' | 'both';
      keepTime: boolean;
      percent: number;
    }) => string;
  };
  metronome: {
    groupLabel: string;
    on: (p: { bpm: number }) => string;
    off: string;
    decreaseTempo: string;
    increaseTempo: string;
    bpmLabel: string;
    tap: string;
    timeSignatureLabel: string;
    countInLabel: string;
    noCountIn: string;
    oneBar: string;
    twoBars: string;
    volumeLabel: string;
    moreControls: string;
    /** Shown when the tempo field will change the tempo from a bar onward. */
    tempoFromBar: (p: { bar: number }) => string;
  };
  piano: {
    shiftDown: string;
    shiftUp: string;
    shiftDownKey: string;
    shiftUpKey: string;
    sustain: string;
    keyLabel: (p: { note: string }) => string;
  };
  score: {
    label: (p: { count: number }) => string;
    displayQuantization: string;
    noGrid: string;
    grid8: string;
    grid16: string;
    grid32: string;
    grid64: string;
    emptyHint: string;
    zoom: string;
    zoomIn: string;
    zoomOut: string;
  };
  takes: {
    title: string;
    newTake: string;
    importTrigger: string;
    importMenuLabel: string;
    importJson: string;
    importMxl: string;
    importMidi: string;
    importUrl: string;
    loading: string;
    empty: string;
    draft: string;
    currentlyOpen: string;
    openLabel: (p: { title: string }) => string;
    moreActionsLabel: (p: { title: string }) => string;
    meta: (p: { notes: number; duration: string; bpm: number; updated: string }) => string;
    newTitle: string;
    rename: string;
    duplicate: string;
    exportJson: string;
    shareJson: string;
    clearNotes: string;
    delete: string;
    backupAll: string;
    restoreBackup: string;
    importFileLabel: string;
    importMxlFileLabel: string;
    importMidiFileLabel: string;
    restoreFileLabel: string;
    removeNotesConfirm: (p: { title: string }) => string;
    deleteConfirm: (p: { title: string }) => string;
    duplicated: string;
    shared: string;
    downloaded: string;
    notesCleared: string;
    deleted: string;
    backupDownloaded: string;
    backupRestored: (p: { imported: number; skipped: number; settingsRestored: boolean }) => string;
  };
  library: {
    title: string;
    hint: string;
    chip: string;
    folderLabel: string;
    folders: {
      originals: string;
      classics: string;
    };
    byline: (p: { composer: string }) => string;
    openLabel: (p: { title: string }) => string;
    meta: (p: { notes: number; duration: string; bpm: number }) => string;
    groupCount: (p: { count: number }) => string;
    filterLabel: string;
    filterPlaceholder: string;
    filterClear: string;
    filterEmpty: (p: { query: string }) => string;
    forkHint: string;
    opening: string;
    openFailed: string;
    descriptions: {
      aBeautifulDay: string;
      eveningTide: string;
      forwardGently: string;
      crookedLanternWaltz: string;
      furElise: string;
      odeToJoyFirstSteps: string;
      canonFirstSteps: string;
      gymnopedie1: string;
      bluesInC: string;
      goodNight: string;
      moonlightSonata: string;
      whereStarlightLingers: string;
      silverwoodTale: string;
      comingOfWinter: string;
      coffeeByTheWindow: string;
      twelveStrokes: string;
    };
  };
  learn: {
    title: string;
    hint: string;
    levelLabel: string;
    levels: {
      beginner: string;
      intermediate: string;
      advanced: string;
    };
    chapterNumber: (p: { order: number }) => string;
    openLabel: (p: { title: string }) => string;
    lockedLabel: (p: { title: string }) => string;
    comingSoon: string;
    completed: string;
    resumeAt: (p: { step: number }) => string;
    stepOf: (p: { step: number; steps: number }) => string;
    progress: (p: { done: number; total: number }) => string;
    exerciseDone: string;
    /** Read out for a row of stars, of which there are always three. */
    stars: (p: { stars: number }) => string;
    playAgain: string;
    /** The closing card of a finished chapter. */
    chapterDone: string;
    weakSteps: string;
    restartChapter: string;
    nextChapter: (p: { title: string }) => string;
    backToLessons: string;
    /** Ends a step played again from the closing card, and goes back to it. */
    replayDone: string;
    /** A key the exercise did not ask for, named. */
    wrongKey: (p: { note: string }) => string;
    /** The right letter, but not the key asked for. */
    wrongOctave: string;
    /** How a line played with the click went: how many of its notes were in time. */
    timedResult: (p: { done: number; total: number }) => string;
    /** Presses that played nothing, listed after the late and missed notes. */
    strayKeys: (p: { count: number }) => string;
    /** The opening note was pressed off the beat it begins on. */
    comeIn: string;
    comeInAgain: string;
    /** A drill asking its slipped rounds a second time. */
    drillAgain: string;
    listen: string;
    showMe: string;
    skipStep: string;
    tryAgain: string;
    next: string;
    back: string;
    finish: string;
    close: string;
    /** Shown when the exercise still needs notes but none are on screen. */
    shiftHint: string;
    /** A chord is in and the pedal is due: pressed for the first time, or changed. */
    pedalPress: string;
    pedalChange: string;
    /** A step needs more keys than a phone held upright can show. */
    rotateHint: string;
    loadingPiano: string;
    loadingChapter: string;
    diagramLabel: string;
    staffLabel: string;
    tryOnPlay: string;
    /** A chapter's closing hand-off: open its piece on Play, in Training. */
    practiseOnPlay: (p: { title: string }) => string;
    practiseOnPlayHint: string;
    /** The same, for a hand-off that also slows the piece and loops one passage of it. */
    practiseOnPlayToolsHint: (p: { speed: number }) => string;
    backToChapters: string;
    /** Recognition steps: a key lights up and the user names it. */
    quizPrompt: string;
    quizCorrect: string;
    quizWrong: (p: { answer: string }) => string;
    quizAnswerLabel: (p: { note: string }) => string;
    /** Drill steps: the app names a note and the user finds it. */
    playNote: (p: { note: string }) => string;
    /** A drill round that names a scale degree rather than a note. */
    playDegree: (p: { degree: number }) => string;
    /** The same, in a key the round names: `key` is already words, from `majorKey`. */
    playDegreeInKey: (p: { key: string; degree: number }) => string;
    /**
     * A drill round that names a major key and asks for its relative minor's
     * home note. `key` is already words, from `majorKey`.
     */
    playRelativeMinor: (p: { key: string }) => string;
    /** Reading rounds, where the question is a staff rather than a name. */
    readNotePrompt: string;
    playWhatYouSee: string;
    /** A triad's quality as a word inside a sentence: the "minor" of "A minor". */
    chordQuality: { major: string; minor: string };
    /** The same, standing alone on an answer button. */
    chordQualityAnswer: { major: string; minor: string };
    /** A triad's name from its root and quality words, in the locale's order. */
    chordName: (p: { note: string; quality: string }) => string;
    /** A drill round that names a chord. */
    playChord: (p: { chord: string }) => string;
    /** Ear rounds: the button that plays the chord or scale in question. */
    hearIt: string;
    chordQualityPrompt: string;
    chordQualityWrong: (p: { answer: string }) => string;
    /** Ear rounds on the three forms of the minor scale. */
    minorFormPrompt: string;
    /** A form as a word inside a sentence, agreeing with the word for a scale. */
    minorForm: { natural: string; harmonic: string; melodic: string };
    /** The same, standing alone on an answer button. */
    minorFormAnswer: { natural: string; harmonic: string; melodic: string };
    minorFormWrong: (p: { answer: string }) => string;
    /** Key-signature rounds: a signature is drawn and the user names its major key. */
    keySignaturePrompt: string;
    /**
     * A major key by its home note, in the words the locale uses for a key —
     * not always the ones it uses for a chord.
     */
    majorKey: (p: { note: string }) => string;
    keySignatureWrong: (p: { key: string }) => string;
    /**
     * What a signature drawn alone shows, for a screen reader: sharps positive,
     * flats negative. Saying "two sharps" states the question, not its answer.
     */
    keySignatureLabel: (p: { fifths: number }) => string;
    /** A drill round that draws a signature and asks for its key's home note. */
    playTonic: string;
    circleLabel: string;
    chapterTitles: LearnChapterMessages;
    chapterBlurbs: LearnChapterMessages;
    partTitles: LearnPartMessages;
  };
  importDialog: {
    title: string;
    titleLabel: string;
    duration: string;
    notes: string;
    tempo: string;
    tempoValue: (p: { bpm: number; numerator: number; denominator: number }) => string;
    repairsHeading: string;
    collisionLegend: string;
    importAsCopy: string;
    replaceExisting: string;
    cancel: string;
    import: string;
    /** Closes the alert saying why a confirmed import could not be stored. */
    close: string;
  };
  importUrlDialog: {
    title: string;
    urlLabel: string;
    placeholder: string;
    hint: string;
    loading: string;
    httpError: (p: { status: number }) => string;
    useFilePicker: string;
    cancel: string;
    fetch: string;
  };
  exportDialog: {
    title: string;
    format: string;
    formatMp3: string;
    formatFlac: string;
    quality: string;
    shareable: (p: { kbps: number }) => string;
    high: (p: { kbps: number }) => string;
    bitsStandard: (p: { bits: number }) => string;
    bitsStudio: (p: { bits: number }) => string;
    loudness: string;
    loudnessNormalized: string;
    loudnessAsPlayed: string;
    includeMetronome: string;
    reverbNote: string;
    longTakeWarning: (p: { mb: number }) => string;
    cancel: string;
    renderAudio: string;
    stageSaving: string;
    stageRendering: string;
    stageEncoding: string;
    summary: (p: { title: string; duration: string }) => string;
    ready: (p: { fromCache: boolean; size: string; duration: string }) => string;
    playPreview: string;
    deleteCached: string;
    /** The button that saves the file, naming its format: "MP3", "FLAC". */
    download: (p: { format: string }) => string;
    shareAudio: string;
    close: string;
    back: string;
    cachedDeleted: string;
    delivered: string;
    deliveredNoShare: string;
    errorCouldNotLoad: string;
    errorStopPlayback: string;
  };
  sheetDialog: {
    title: string;
    summary: (p: { title: string; measures: number }) => string;
    paperSize: string;
    paperA4: string;
    paperLetter: string;
    grid: string;
    grid8: string;
    grid16: string;
    grid32: string;
    grid64: string;
    gridHint: string;
    keySignature: string;
    /** Both tonics already carry their own accidental signs, e.g. "E♭". */
    keyName: (p: { major: string; minor: string }) => string;
    keyHint: string;
    previewLabel: string;
    pageEstimate: (p: { pages: number }) => string;
    generate: string;
    workingLayout: string;
    workingPage: (p: { page: number; pages: number }) => string;
    workingAssemble: string;
    ready: (p: { pages: number; size: string }) => string;
    downloadPdf: string;
    sharePdf: string;
    cancel: string;
    close: string;
    back: string;
    delivered: string;
    deliveredNoShare: string;
    errorCouldNotLoad: string;
    tooManyPages: (p: { pages: number; max: number }) => string;
  };
  settings: {
    title: string;
    /** The section switch's name, and its sections in switch order. */
    sectionLabel: string;
    sections: {
      sound: string;
      playing: string;
      display: string;
      app: string;
    };
    /** Group headings within the sections (Piano, Storage… are named below). */
    playback: string;
    touch: string;
    controllers: string;
    keys: string;
    installUpdates: string;
    language: string;
    appearance: string;
    theme: string;
    themeDark: string;
    themeLight: string;
    themeSystem: string;
    storage: string;
    diagnostics: string;
    reset: string;
    piano: string;
    pianoHint: string;
    pianoSalamanderDesc: string;
    pianoHeadroomDesc: string;
    pianoBitklavierDesc: string;
    pianoWurlitzerDesc: string;
    pianoSwitching: string;
    /** A piano that failed to load, and the one that plays on instead. */
    pianoSwitchFailed: (p: { piano: string; current: string }) => string;
    pianoVolume: string;
    reverb: string;
    /** The room the reverb models, and its choices, smallest first. */
    reverbRoom: string;
    reverbRooms: {
      studio: string;
      room: string;
      hall: string;
      cathedral: string;
    };
    /** The switch for the grands' tone ramps, and what it does. */
    toneFollowsTouch: string;
    toneFollowsTouchHint: string;
    velocity: string;
    velocityTouch: string;
    velocityFixed: string;
    fixedVelocity: string;
    touchSensitivity: string;
    touchSensitivityLight: string;
    touchSensitivityNormal: string;
    touchSensitivityFirm: string;
    touchSensitivityHint: string;
    accentHint: string;
    midiVelocityCurve: string;
    midiCurveLight: string;
    midiCurveNormal: string;
    midiCurveHeavy: string;
    midiCurveHint: string;
    midiVelocityRange: string;
    midiRangeNone: string;
    midiRangeSet: (p: { min: number; max: number }) => string;
    midiCalibrate: string;
    midiCalibrateReset: string;
    midiCalibrateCancel: string;
    midiCalibrateSoftest: string;
    midiCalibrateLoudest: (p: { softest: number }) => string;
    midiCalibrateRejected: string;
    noteLabels: string;
    /** The switch for finger numbers on the falling notes, and where they come from. */
    fingerNumbers: string;
    fingerNumbersHint: string;
    /** The switch that shades lit keys and falling notes by velocity, and what it does. */
    velocityShading: string;
    velocityShadingHint: string;
    followPlayback: string;
    scrubAudition: string;
    backgroundPlayback: string;
    backgroundPlaybackHint: string;
    gamepad: string;
    gamepadHint: string;
    midi: string;
    midiHint: string;
    midiConnect: string;
    midiConnecting: string;
    midiDenied: string;
    midiUnsupported: string;
    midiNoDevices: string;
    midiDevices: (p: { names: string }) => string;
    midiError: string;
    bluetoothMidi: string;
    bluetoothMidiHint: string;
    bluetoothMidiConnect: string;
    bluetoothMidiReconnect: (p: { name: string }) => string;
    bluetoothMidiDisconnect: string;
    bluetoothMidiRetry: string;
    bluetoothMidiIdle: string;
    bluetoothMidiLast: (p: { name: string }) => string;
    bluetoothMidiChoosing: string;
    bluetoothMidiConnecting: (p: { name: string }) => string;
    bluetoothMidiConnected: (p: { name: string }) => string;
    bluetoothMidiReconnecting: (p: { name: string }) => string;
    bluetoothMidiFailed: (p: { name: string }) => string;
    bluetoothMidiFailedAny: string;
    bluetoothMidiNoAdapter: string;
    bluetoothMidiBlocked: string;
    bluetoothMidiUnsupported: string;
    keyLights: string;
    keyLightsHint: (p: { name: string }) => string;
    keyLightsAllowUsb: string;
    keyLightsUsbHint: (p: { name: string }) => string;
    keyLightsUsbDenied: string;
    keyLightsUsbError: string;
    checking: string;
    downloadPiano: (p: { piano: string; size: string }) => string;
    deletePiano: (p: { piano: string }) => string;
    retryPiano: (p: { piano: string }) => string;
    couldNotCheck: string;
    downloadFailed: string;
    downloading: (p: { loaded: string; total: string }) => string;
    /** A piano downloaded for offline use, beside its Delete button. */
    offlineReady: string;
    persistGranted: string;
    persistNotGranted: string;
    persistUnknown: string;
    storageUsing: (p: { usage: string; quota: string }) => string;
    takesLocalHint: string;
    runningInstalled: string;
    installApp: string;
    installHintPre: string;
    addToHomeScreen: string;
    installHintPost: string;
    updateReady: string;
    finishPlaying: string;
    applyUpdate: string;
    upToDate: (p: { version: string }) => string;
    /** The fold the capability list and output latency sit in. */
    deviceDetails: string;
    outputLatency: (p: { ms: number }) => string;
    iphoneHint: string;
    resetSettings: string;
    deleteSamplesConfirm: string;
    resetConfirm: string;
    capabilities: {
      standaloneDisplayMode: string;
      beforeInstallPrompt: string;
      share: string;
      shareFiles: string;
      storagePersist: string;
      storageEstimate: string;
      fileSystemAccess: string;
      wakeLock: string;
      audioWorklet: string;
      webCodecsAudioEncoder: string;
      pointerEvents: string;
      touch: string;
      gamepad: string;
      webMidi: string;
      webBluetooth: string;
    };
  };
  about: {
    title: string;
    intro: string;
    online: string;
    offline: string;
    swReady: string;
    swNotReady: string;
    featuresTitle: string;
    features: readonly { title: string; body: string }[];
    privacyTitle: string;
    privacyBody: string;
    privacyLink: string;
    supportLink: string;
    backgroundHint: string;
    installTitle: string;
    installBody: string;
    credits: string;
    creditLine: string;
    pianosTitle: string;
    /**
     * Each piano's credit, then how its recordings were adapted. The piano's
     * name comes before them, and links to its source and licence after.
     */
    pianoCredits: Record<
      'salamander' | 'headroom' | 'bitklavier' | 'wurlitzer',
      { credit: string; adapted: string }
    >;
    /** Link text for where a piano's original recordings are published. */
    source: string;
    softwareTitle: string;
    /** What each one does in the app; its name comes before, its licence after. */
    software: { lame: string; pdfLib: string; fraunces: string; musicFont: string };
    /** Followed by a link to THIRD_PARTY_NOTICES.md. */
    notices: string;
    version: (p: { version: string }) => string;
  };
  errors: Record<ErrorMessageKey, string>;
  repairs: {
    takeId: string;
    title: string;
    timestamp: (p: { field: string }) => string;
    samplePackVersion: string;
    tempoDefaulted: string;
    bpmClamped: string;
    countInClamped: string;
    tempoChangesRepaired: string;
    instrumentDefaulted: string;
    reverbRoomDropped: string;
    noteTimingRounded: string;
    noteIdsAssigned: (p: { count: number }) => string;
    displayReset: string;
  };
  /** Native language names shown in the Language dropdown. */
  languageNames: Record<SupportedLanguage, string>;
}

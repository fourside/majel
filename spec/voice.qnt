module voice {
  pure val PHASE_MAX = 15
  pure val HOLD = 1
  pure val ASK_TIMEOUT = 12
  pure val RECORD_MAX = 4
  pure val SPEAK_MAX = 4
  pure val FOLLOWUPS = 2
  pure val WAKES = 2
  pure val MAX_U = WAKES * (1 + FOLLOWUPS)

  type Ui = { view: str, open: bool, closeIn: int, transcript: int, response: int }
  type Voice = { mode: str, turn: int, u: int, real: bool, skip: bool, t: int }
  type Entry = { role: str, u: int }

  var ui: Ui
  var voice: Voice
  var pending: Set[int]
  var history: List[Entry]
  var nextU: int
  var wakes: int

  pure val asleep: Voice = { mode: "asleep", turn: 0, u: 0, real: false, skip: false, t: 0 }

  pure def recording(turn: int): Voice = { ...asleep, mode: "recording", turn: turn }

  pure def reading(v: Voice, real: bool, skip: bool): Voice =
    { ...v, mode: "reading", real: real, skip: skip, t: 0 }

  pure def onPhase(s: Ui, phase: str, transcription: int, response: int): Ui = {
    val s1 = if (transcription > 0) { ...s, transcript: transcription, response: 0 } else s
    val s2 = if (response > 0) { ...s1, response: response } else s1
    if (phase == "done") {
      if (s2.view == "idle") { ...s2, open: false } else { ...s2, open: false, closeIn: HOLD }
    } else if (phase == "speaking" and not(s2.open)) {
      s2
    } else {
      val answering = phase == "speaking" or (phase == "followup" and s2.view == "answer")
      { ...s2, open: true, view: if (answering) "answer" else "waiting", closeIn: PHASE_MAX }
    }
  }

  action init = all {
    ui' = { view: "idle", open: false, closeIn: -1, transcript: 0, response: 0 },
    voice' = asleep,
    pending' = Set(),
    history' = List(),
    nextU' = 1,
    wakes' = 0,
  }

  action wake = all {
    voice.mode == "asleep",
    wakes < WAKES,
    ui' = onPhase(ui, "listening", 0, 0),
    voice' = recording(0),
    wakes' = wakes + 1,
    pending' = pending,
    history' = history,
    nextU' = nextU,
  }

  action hearNothing = all {
    voice.mode == "recording",
    ui' = onPhase(ui, "done", 0, 0),
    voice' = asleep,
    pending' = pending,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  action hearUtterance = all {
    voice.mode == "recording",
    ui' = onPhase(ui, "thinking", nextU, 0),
    history' = history,
    pending' = pending.union(Set(nextU)),
    voice' = { ...voice, mode: "asking", u: nextU, t: 0 },
    nextU' = nextU + 1,
    wakes' = wakes,
  }

  def awaited(u: int): bool = voice.mode == "asking" and voice.u == u

  action chatSucceeds(u: int): bool = all {
    pending.contains(u),
    nondet skip = Set(true, false).oneOf()
    all {
      history' = if (awaited(u))
        history.append({ role: "user", u: u }).append({ role: "assistant", u: u })
      else history,
      ui' = if (awaited(u)) onPhase(ui, "speaking", 0, u) else ui,
      pending' = pending.exclude(Set(u)),
      voice' = if (awaited(u)) reading(voice, true, skip) else voice,
      nextU' = nextU,
      wakes' = wakes,
    },
  }

  action chatFails(u: int): bool = all {
    pending.contains(u),
    ui' = if (awaited(u)) onPhase(ui, "done", 0, 0) else ui,
    pending' = pending.exclude(Set(u)),
    voice' = if (awaited(u)) reading(voice, false, true) else voice,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  action askTimesOut = all {
    voice.mode == "asking",
    voice.t == ASK_TIMEOUT,
    voice' = reading(voice, false, true),
    ui' = ui,
    pending' = pending,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  action finishReading = all {
    voice.mode == "reading",
    val ends = voice.skip or voice.turn == FOLLOWUPS
    all {
      ui' = onPhase(ui, if (ends) "done" else "followup", 0, 0),
      voice' = if (ends) asleep else recording(voice.turn + 1),
    },
    pending' = pending,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  action uiCloses = all {
    ui.closeIn == 0,
    ui' = { ...ui, open: false, view: "idle", closeIn: -1 },
    voice' = voice,
    pending' = pending,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  val voiceMayWait =
    (voice.mode == "recording" and voice.t < RECORD_MAX)
    or (voice.mode == "asking" and voice.t < ASK_TIMEOUT)
    or (voice.mode == "reading" and voice.t < SPEAK_MAX)
    or voice.mode == "asleep"

  action tick = all {
    ui.closeIn != 0,
    voiceMayWait,
    ui' = if (ui.closeIn > 0) { ...ui, closeIn: ui.closeIn - 1 } else ui,
    voice' = if (voice.mode == "asleep") voice else { ...voice, t: voice.t + 1 },
    pending' = pending,
    history' = history,
    nextU' = nextU,
    wakes' = wakes,
  }

  action step = {
    nondet u = 1.to(MAX_U).oneOf()
    any {
      wake,
      hearNothing,
      hearUtterance,
      chatSucceeds(u),
      chatFails(u),
      askTimesOut,
      finishReading,
      uiCloses,
      tick,
    }
  }

  val answerIsForLatestRequest =
    ui.view == "answer" implies (ui.response == ui.transcript and ui.transcript == nextU - 1)

  val waitingIsVisible = voice.mode == "asking" implies ui.view != "idle"

  val spokenReplyIsShown =
    (voice.mode == "reading" and voice.real)
      implies (ui.view == "answer" and ui.response == voice.u)

  val historyPairsReplies = history.indices().forall(i =>
    history[i].role == "assistant" implies
      (i > 0 and history[i - 1] == { role: "user", u: history[i].u })
  )

  val dashboardWillClose = ui.view != "idle" implies ui.closeIn >= 0

  val safety = answerIsForLatestRequest and waitingIsVisible and spokenReplyIsShown
    and historyPairsReplies and dashboardWillClose
}

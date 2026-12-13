module audio {
  pure val MAX_ACTIONS = 4
  pure val MAX_THREADS = 8

  type Proc = { alive: bool, paused: bool, quitting: bool }
  type Thread = { flow: str, pc: str, next: str, p: int, target: int, gen: int, armed: bool, voice: bool }

  var procs: int -> Proc
  var nextProc: int
  var mpvProcess: int
  var mpvExited: int
  var playback: str
  var watching: Set[int]
  var threads: int -> Thread
  var nextThread: int
  var timer: str
  var ringGen: int
  var actions: int

  pure val idleThread: Thread =
    { flow: "", pc: "done", next: "done", p: 0, target: 0, gen: 0, armed: false, voice: false }

  def alive(p: int): bool = procs.keys().contains(p) and procs.get(p).alive

  def liveProcs: Set[int] = procs.keys().filter(p => procs.get(p).alive)

  def socketOwner: int = if (alive(nextProc - 1)) nextProc - 1 else 0

  def running(t: int): bool = threads.keys().contains(t) and threads.get(t).pc != "done"

  def voiceBusy: bool = threads.keys().exists(t => running(t) and threads.get(t).voice)

  action init = all {
    procs' = Map(),
    nextProc' = 1,
    mpvProcess' = 0,
    mpvExited' = 0,
    playback' = "idle",
    watching' = Set(),
    threads' = Map(),
    nextThread' = 1,
    timer' = "idle",
    ringGen' = 0,
    actions' = 0,
  }

  action unchangedPlayer = all {
    procs' = procs,
    nextProc' = nextProc,
    mpvProcess' = mpvProcess,
    mpvExited' = mpvExited,
    playback' = playback,
    watching' = watching,
  }

  def withThread(th: Thread): int -> Thread = threads.put(nextThread, th)

  def stopThread(voice: bool): Thread =
    { ...idleThread, flow: "stop", pc: "stop.ipc", target: socketOwner, voice: voice }

  action spawnThread(th: Thread): bool = all {
    nextThread < MAX_THREADS,
    threads' = withThread(th),
    nextThread' = nextThread + 1,
  }

  action noThread = all { threads' = threads, nextThread' = nextThread }

  action quiet(voice: bool): bool =
    if (mpvProcess != 0) spawnThread(stopThread(voice)) else noThread

  action userSetsTimer = all {
    actions < MAX_ACTIONS,
    actions' = actions + 1,
    timer' = "running",
    ringGen' = ringGen,
    unchangedPlayer,
    if (timer == "ringing") quiet(false) else noThread,
  }

  action userCancelsTimer = all {
    actions < MAX_ACTIONS,
    timer != "idle",
    actions' = actions + 1,
    timer' = "idle",
    ringGen' = ringGen,
    unchangedPlayer,
    if (timer == "ringing") quiet(false) else noThread,
  }

  action spawnMpv = all {
    procs' = procs.put(nextProc, { alive: true, paused: false, quitting: false }),
    nextProc' = nextProc + 1,
    mpvProcess' = nextProc,
    mpvExited' = nextProc,
    playback' = "playing",
    watching' = watching.union(Set(nextProc)),
  }

  action alarmIsDue = all {
    timer == "running",
    timer' = "ringing",
    ringGen' = ringGen + 1,
    actions' = actions,
    if (mpvProcess == 0) all {
      spawnMpv,
      spawnThread({ ...idleThread, flow: "ring", pc: "ring.wait", p: nextProc, gen: ringGen + 1 }),
    } else all {
      unchangedPlayer,
      spawnThread({ ...idleThread, flow: "ring", pc: "stop.ipc", next: "spawn", target: socketOwner, gen: ringGen + 1 }),
    },
  }

  action ringingGivesUp = all {
    timer == "ringing",
    timer' = "idle",
    ringGen' = ringGen,
    actions' = actions,
    unchangedPlayer,
    quiet(false),
  }

  action userCommands(flow: str): bool = all {
    actions < MAX_ACTIONS,
    not(voiceBusy),
    actions' = actions + 1,
    timer' = timer,
    ringGen' = ringGen,
    unchangedPlayer,
    if (flow == "stop" and playback != "idle")
      quiet(true)
    else if (flow == "pause" and playback == "playing")
      spawnThread({ ...idleThread, flow: "pause", pc: "ipc", target: socketOwner, voice: true })
    else if (flow == "resume" and playback == "paused")
      spawnThread({ ...idleThread, flow: "resume", pc: "ipc", target: socketOwner, voice: true })
    else noThread,
  }

  action setThread(t: int, th: Thread): bool = all {
    threads' = threads.set(t, th),
    nextThread' = nextThread,
    timer' = timer,
    ringGen' = ringGen,
    actions' = actions,
  }

  action ringEnds(t: int): bool = all {
    running(t),
    threads.get(t).pc == "ring.wait",
    not(alive(threads.get(t).p)),
    unchangedPlayer,
    threads' = threads.set(t, { ...threads.get(t), pc: "done" }),
    nextThread' = nextThread,
    timer' = if (timer == "ringing" and ringGen == threads.get(t).gen) "idle" else timer,
    ringGen' = ringGen,
    actions' = actions,
  }

  def deliver(command: str, target: int): int -> Proc =
    if (not(alive(target))) procs
    else if (command == "quit") procs.set(target, { ...procs.get(target), quitting: true })
    else procs.set(target, { ...procs.get(target), paused: command == "pause" })

  action stopIpcReturns(t: int): bool = all {
    running(t),
    threads.get(t).pc == "stop.ipc",
    procs' = deliver("quit", threads.get(t).target),
    nextProc' = nextProc,
    mpvProcess' = mpvProcess,
    mpvExited' = mpvExited,
    playback' = playback,
    watching' = watching,
    setThread(t, { ...threads.get(t), pc: "stop.wait", p: mpvExited, armed: true }),
  }

  action stopWaitReturns(t: int): bool = all {
    running(t),
    threads.get(t).pc == "stop.wait",
    not(alive(threads.get(t).p)),
    if (threads.get(t).next == "spawn") all {
      spawnMpv,
      setThread(t, { ...threads.get(t), pc: "ring.wait", p: nextProc, next: "done", armed: false }),
    } else all {
      procs' = procs,
      nextProc' = nextProc,
      mpvProcess' = 0,
      mpvExited' = 0,
      playback' = "idle",
      watching' = watching,
      setThread(t, { ...threads.get(t), pc: "done", armed: false }),
    },
  }

  action killTimerFires(t: int): bool = all {
    running(t),
    threads.get(t).armed,
    if (alive(mpvProcess)) exit(mpvProcess) else unchangedPlayer,
    setThread(t, { ...threads.get(t), armed: false }),
  }

  action ipcReturns(t: int): bool = all {
    running(t),
    threads.get(t).pc == "ipc",
    procs' = deliver(threads.get(t).flow, threads.get(t).target),
    nextProc' = nextProc,
    mpvProcess' = mpvProcess,
    mpvExited' = mpvExited,
    playback' = if (threads.get(t).flow == "pause") "paused" else "playing",
    watching' = watching,
    setThread(t, { ...threads.get(t), pc: "done" }),
  }

  action exit(p: int): bool = all {
    procs' = procs.set(p, { ...procs.get(p), alive: false }),
    nextProc' = nextProc,
    mpvProcess' = if (mpvProcess == p) 0 else mpvProcess,
    mpvExited' = if (mpvProcess == p) 0 else mpvExited,
    playback' = if (mpvProcess == p) "idle" else playback,
    watching' = watching.exclude(Set(p)),
  }

  action mpvExits(p: int): bool = all {
    alive(p),
    not(procs.get(p).paused) or procs.get(p).quitting,
    exit(p),
    threads' = threads,
    nextThread' = nextThread,
    timer' = timer,
    ringGen' = ringGen,
    actions' = actions,
  }

  action step = {
    nondet t = 1.to(MAX_THREADS).oneOf()
    nondet p = 1.to(MAX_THREADS).oneOf()
    nondet flow = Set("stop", "pause", "resume").oneOf()
    any {
      userSetsTimer,
      userCancelsTimer,
      alarmIsDue,
      ringingGivesUp,
      userCommands(flow),
      ringEnds(t),
      stopIpcReturns(t),
      stopWaitReturns(t),
      killTimerFires(t),
      ipcReturns(t),
      mpvExits(p),
    }
  }

  def settled: bool =
    threads.keys().forall(t => not(running(t)) or threads.get(t).pc == "ring.wait")

  def sounding: Set[int] = liveProcs.filter(p => not(procs.get(p).paused))

  val atMostOneMpv = liveProcs.size() <= 1

  val stateMatchesMpv = settled implies (
    (playback == "idle" iff liveProcs == Set())
      and (playback == "playing" iff (alive(mpvProcess) and not(procs.get(mpvProcess).paused)))
      and (playback == "paused" iff (alive(mpvProcess) and procs.get(mpvProcess).paused))
  )

  val alarmOnlyWhileRinging = settled implies (sounding != Set() implies timer == "ringing")

  val safety = atMostOneMpv and stateMatchesMpv and alarmOnlyWhileRinging
}

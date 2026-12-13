module audio {
  pure val MAX_ACTIONS = 4
  pure val MAX_THREADS = 8

  type Proc = { alive: bool, paused: bool, quitting: bool }
  type Thread = { flow: str, pc: str, p: int, target: int, gen: int, armed: bool, voice: bool }

  var procs: int -> Proc
  var nextProc: int
  var mpvProcess: int
  var playback: str
  var threads: int -> Thread
  var queue: List[int]
  var nextThread: int
  var timer: str
  var ringGen: int
  var actions: int

  pure val idleThread: Thread =
    { flow: "", pc: "done", p: 0, target: 0, gen: 0, armed: false, voice: false }

  pure val deadProc: Proc = { alive: false, paused: false, quitting: false }

  def alive(p: int): bool = procs.keys().contains(p) and procs.get(p).alive

  def liveProcs: Set[int] = procs.keys().filter(p => procs.get(p).alive)

  def socketOwner: int = if (alive(nextProc - 1)) nextProc - 1 else 0

  def running(t: int): bool = threads.keys().contains(t) and threads.get(t).pc != "done"

  def voiceBusy: bool = threads.keys().exists(t => running(t) and threads.get(t).voice)

  def first(t: int): bool = queue.length() > 0 and queue[0] == t

  action init = all {
    procs' = Map(),
    nextProc' = 1,
    mpvProcess' = 0,
    playback' = "idle",
    threads' = Map(),
    queue' = List(),
    nextThread' = 1,
    timer' = "idle",
    ringGen' = 0,
    actions' = 0,
  }

  action unchangedPlayer = all {
    procs' = procs,
    nextProc' = nextProc,
    mpvProcess' = mpvProcess,
    playback' = playback,
  }

  action unchangedWorld = all {
    timer' = timer,
    ringGen' = ringGen,
    actions' = actions,
  }

  action enqueue(th: Thread): bool = all {
    nextThread < MAX_THREADS,
    threads' = threads.put(nextThread, th),
    queue' = queue.append(nextThread),
    nextThread' = nextThread + 1,
  }

  action noThread = all { threads' = threads, queue' = queue, nextThread' = nextThread }

  pure def op(flow: str, voice: bool): Thread = { ...idleThread, flow: flow, pc: "begin", voice: voice }

  action userSetsTimer = all {
    actions < MAX_ACTIONS,
    actions' = actions + 1,
    timer' = "running",
    ringGen' = ringGen,
    unchangedPlayer,
    if (timer == "ringing") enqueue(op("stop", false)) else noThread,
  }

  action userCancelsTimer = all {
    actions < MAX_ACTIONS,
    timer != "idle",
    actions' = actions + 1,
    timer' = "idle",
    ringGen' = ringGen,
    unchangedPlayer,
    if (timer == "ringing") enqueue(op("stop", false)) else noThread,
  }

  action alarmIsDue = all {
    timer == "running",
    timer' = "ringing",
    ringGen' = ringGen + 1,
    actions' = actions,
    unchangedPlayer,
    enqueue({ ...op("play", false), gen: ringGen + 1 }),
  }

  action ringingGivesUp = all {
    timer == "ringing",
    timer' = "idle",
    ringGen' = ringGen,
    actions' = actions,
    unchangedPlayer,
    enqueue(op("stop", false)),
  }

  action userCommands(flow: str): bool = all {
    actions < MAX_ACTIONS,
    not(voiceBusy),
    actions' = actions + 1,
    timer' = timer,
    ringGen' = ringGen,
    unchangedPlayer,
    if ((flow == "stop" and playback != "idle")
      or (flow == "pause" and playback == "playing")
      or (flow == "resume" and playback == "paused"))
      enqueue(op(flow, true))
    else noThread,
  }

  action leaveQueue(t: int, th: Thread): bool = all {
    threads' = threads.set(t, if (th.pc == "done") idleThread else th),
    queue' = queue.slice(1, queue.length()),
    nextThread' = nextThread,
  }

  action stayInQueue(t: int, th: Thread): bool = all {
    threads' = threads.set(t, th),
    queue' = queue,
    nextThread' = nextThread,
  }

  action spawnMpv = all {
    procs' = procs.put(nextProc, { alive: true, paused: false, quitting: false }),
    nextProc' = nextProc + 1,
    mpvProcess' = nextProc,
    playback' = "playing",
  }

  def quitCurrent(th: Thread): Thread =
    { ...th, pc: "stop.ipc", p: mpvProcess, target: socketOwner }

  action begins(t: int): bool = all {
    first(t),
    threads.get(t).pc == "begin",
    unchangedWorld,
    val th = threads.get(t)
    if (th.flow == "play" and mpvProcess == 0) all {
      spawnMpv,
      leaveQueue(t, { ...th, pc: "ring.wait", p: nextProc }),
    } else if (th.flow == "play" or (th.flow == "stop" and mpvProcess != 0)) all {
      unchangedPlayer,
      stayInQueue(t, quitCurrent(th)),
    } else if ((th.flow == "pause" and playback == "playing")
      or (th.flow == "resume" and playback == "paused")) all {
      unchangedPlayer,
      stayInQueue(t, { ...th, pc: "ipc", p: mpvProcess, target: socketOwner }),
    } else all {
      unchangedPlayer,
      leaveQueue(t, idleThread),
    },
  }

  def deliver(command: str, target: int): int -> Proc =
    if (not(alive(target))) procs
    else if (command == "quit") procs.set(target, { ...procs.get(target), quitting: true })
    else procs.set(target, { ...procs.get(target), paused: command == "pause" })

  action stopIpcReturns(t: int): bool = all {
    first(t),
    threads.get(t).pc == "stop.ipc",
    procs' = deliver("quit", threads.get(t).target),
    nextProc' = nextProc,
    mpvProcess' = mpvProcess,
    playback' = playback,
    unchangedWorld,
    stayInQueue(t, { ...threads.get(t), pc: "stop.wait", armed: true }),
  }

  action stopWaitReturns(t: int): bool = all {
    first(t),
    threads.get(t).pc == "stop.wait",
    not(alive(threads.get(t).p)),
    unchangedWorld,
    val th = { ...threads.get(t), armed: false }
    if (th.flow == "play") all {
      spawnMpv,
      leaveQueue(t, { ...th, pc: "ring.wait", p: nextProc }),
    } else all {
      unchangedPlayer,
      leaveQueue(t, idleThread),
    },
  }

  action killTimerFires(t: int): bool = all {
    running(t),
    threads.get(t).armed,
    unchangedWorld,
    if (alive(threads.get(t).p)) exit(threads.get(t).p) else unchangedPlayer,
    stayInQueue(t, { ...threads.get(t), armed: false }),
  }

  action ipcReturns(t: int): bool = all {
    first(t),
    threads.get(t).pc == "ipc",
    val th = threads.get(t)
    all {
      procs' = deliver(th.flow, th.target),
      nextProc' = nextProc,
      mpvProcess' = mpvProcess,
      playback' = if (alive(th.target) and mpvProcess == th.p)
        (if (th.flow == "pause") "paused" else "playing")
      else playback,
    },
    unchangedWorld,
    leaveQueue(t, idleThread),
  }

  action ringEnds(t: int): bool = all {
    running(t),
    threads.get(t).pc == "ring.wait",
    not(alive(threads.get(t).p)),
    unchangedPlayer,
    threads' = threads.set(t, idleThread),
    queue' = queue,
    nextThread' = nextThread,
    timer' = if (timer == "ringing" and ringGen == threads.get(t).gen) "idle" else timer,
    ringGen' = ringGen,
    actions' = actions,
  }

  action exit(p: int): bool = all {
    procs' = procs.set(p, deadProc),
    nextProc' = nextProc,
    mpvProcess' = if (mpvProcess == p) 0 else mpvProcess,
    playback' = if (mpvProcess == p) "idle" else playback,
  }

  action mpvExits(p: int): bool = all {
    alive(p),
    not(procs.get(p).paused) or procs.get(p).quitting,
    exit(p),
    noThread,
    unchangedWorld,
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
      begins(t),
      stopIpcReturns(t),
      stopWaitReturns(t),
      killTimerFires(t),
      ipcReturns(t),
      ringEnds(t),
      mpvExits(p),
    }
  }

  def settled: bool = queue.length() == 0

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

-- GalacticRacerCamera: keeps the camera view you chose when you change vehicle.
-- The game remembers a view per kind of vehicle and often refuses to change it before a race. This mod notes the view
-- you pick with the camera button, and in the next vehicle presses that button for you until the same view is on.
-- It only calls the game's own "change camera". Switch off: ENABLED = false below, or delete enabled.txt beside Scripts.
local ENABLED = true

local UEHelpers = require("UEHelpers")
local LOG = SWGR_CAMERA_LOG or "Z:\\dev\\shm\\swgr_camera.log"
local EVERY = 0.1            -- s between looks
local PRESS_WINDOW = 1.0     -- s in which a new view counts as the result of your press
local STEP = 0.7             -- s between two presses by the mod: long enough to see what the last one did
local MOVING = 30.0          -- km/h: from here on the race has started
local GIVE_UP = 20.0         -- s of driving without reaching the view
local SLOW_AFTER = 60        -- presses without effect before it only tries every SLOW seconds: an intro can wait for minutes
local SLOW = 2.0
local LEARN_AFTER = 8.0      -- s of driving in one view before it counts as chosen, while nothing is remembered yet

-- The chosen view is kept next to the script, so it survives a restart of the game.
local here = ((debug.getinfo(1, "S") or {}).source or ""):match("^@?(.*[\\/])")
local SAVED = SWGR_CAMERA_SAVED or (here or "ue4ss\\Mods\\GalacticRacerCamera\\Scripts\\") .. "view.txt"

local out = io.open(LOG, "wb")
local lines = 0
local function log(s)
    if not out or lines > 5000 then return end
    lines = lines + 1
    out:write(string.format("%.2f %s\n", os.clock(), s)) out:flush()
end
local function try(f) local ok, r = pcall(f) if ok then return r end end
local function valid(o) return o ~= nil and try(function() return o:IsValid() end) == true end

local wanted = nil
do
    local f = io.open(SAVED, "r")
    if f then wanted = f:read("l") f:close() end
    if wanted == "" then wanted = nil end
end
local function choose(view)
    if view == wanted then return end
    wanted = view
    log("you chose " .. view)
    local f = io.open(SAVED, "w")
    if f then f:write(view, "\n") f:close() else log("could not save to " .. SAVED) end
end

local function viewOf(camera)
    local v = try(function() return camera:GetActiveStackName():ToString() end)
    if v == "" or v == "None" then return nil end
    return v
end

-- The same view has other names in other vehicles: VehicleBonnetCam in a speeder is VehicleBonnet in a podracer.
local function same(a, b)
    local function plain(v) return (v:gsub("^Vehicle", ""):gsub("Cam$", ""):lower()) end
    return a ~= nil and b ~= nil and plain(a) == plain(b)
end

local pawnAddr, camera, lastView = nil, nil, nil
local viewSince = 0
local yourPress, mine = -100, false
local job = nil              -- what is left to do for this vehicle: { presses, next, moving, seen, from }

local function press(now)
    job.presses, job.from = job.presses + 1, lastView
    job.next = now + (job.presses > SLOW_AFTER and SLOW or STEP)
    mine = true
    local ok, err = pcall(function() camera:OnChangeCamera() end)
    mine = false
    if not ok then log("change camera failed: " .. tostring(err)) job = nil end
end

local function work(now, pawn)
    if not job or not lastView or now < job.next then return end
    local speed = try(function() return pawn.VehicleStateComponent.VehicleState.SpeedKmph end)
    if type(speed) == "number" and speed > MOVING then job.moving = job.moving or now end
    if same(lastView, wanted) then
        -- the game may still reset the view at the start, so look again until the race is under way
        if not job.reached then job.reached = true log(string.format("view %s after %d presses", wanted, job.presses)) end
        job.seen, job.from, job.next = {}, nil, now + STEP
        if job.moving and now - job.moving > 2 then job = nil end
        return
    end
    job.reached = false
    if job.moving and now - job.moving > GIVE_UP then
        log("gave up: still " .. lastView .. ", wanted " .. wanted) job = nil return
    end
    if job.from and job.from ~= lastView then
        if job.seen[lastView] then log("this vehicle has no view " .. wanted) job = nil return end
        job.seen[lastView] = true
    end
    press(now)
end

local hooked = false
local function hook()
    if hooked then return end
    hooked = true
    local ok, err = pcall(RegisterHook, "/Script/Griffin.VehicleCameraComponent:OnChangeCamera", function()
        if not mine then yourPress = os.clock() end
    end)
    if not ok then log("hook failed: " .. tostring(err)) end
end

local controller, nextSearch = nil, 0
local function look(now)
    if not valid(controller) then
        controller = nil
        if now < nextSearch then return end
        nextSearch = now + 2     -- this search goes through every object in the game
        controller = try(UEHelpers.GetPlayerController)
        if not valid(controller) then controller = nil return end
    end
    local pawn = try(function() return controller.Pawn end)
    local addr = valid(pawn) and try(function() return pawn:GetAddress() end) or nil
    if addr ~= pawnAddr then
        pawnAddr, camera, lastView, job, yourPress = addr, nil, nil, nil, -100
        local c = addr and try(function() return pawn.BP_VehicleCameraComponent end)
        if valid(c) then
            camera = c
            hook()
            log("vehicle " .. (try(function() return pawn:GetClass():GetFName():ToString() end) or "?"))
            if wanted then job = { presses = 0, next = now + 1, seen = {} } end
        end
    end
    if not valid(camera) then return end
    local view = viewOf(camera)
    if view ~= lastView then
        log("view " .. tostring(view))
        if view and lastView and now - yourPress < PRESS_WINDOW then
            choose(view)
            job = nil            -- you are choosing yourself: leave it alone
        end
        lastView, viewSince = view, now
    end
    -- The game puts a vehicle's own last view on by itself, so you may never press the button: learn from driving, too.
    if not wanted and view and now - viewSince > LEARN_AFTER then
        local speed = try(function() return pawn.VehicleStateComponent.VehicleState.SpeedKmph end)
        if type(speed) == "number" and speed > MOVING then choose(view) end
    end
    work(now, pawn)
end

local nextLook, failed = 0, 0
local function tick()
    local now = os.clock()
    if now < nextLook or failed > 20 then return end
    nextLook = now + EVERY
    local ok, err = pcall(look, now)
    if not ok then failed = failed + 1 log("ERROR " .. tostring(err)) end
end

if not ENABLED then log("switched off") return end
if RegisterEngineTickPostCallback then RegisterEngineTickPostCallback(function() tick() end)
else LoopInGameThreadAfterFrames(1, function() tick() return false end) end
log("loaded, remembered view: " .. tostring(wanted))

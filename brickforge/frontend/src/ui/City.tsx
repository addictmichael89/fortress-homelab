// City editor overlay: place builds/kits/objects, draw joined roads, and turn/move/copy/remove things.
import { Blocks, Check, Copy, Move, Route, RotateCw, Search, Trash2, Undo2, X } from "lucide-react";
import { useEffect } from "react";
import {
  beginRoadStroke,
  cancelMove,
  cancelPlace,
  closeCity,
  move,
  pickThing,
  place,
  remove,
  road,
  setPanelOpen,
  startMove,
  startPlace,
  toggleRoadMode,
  turnPlacing,
  turnThing,
  undo,
  useCity,
} from "../lib/city";
import { set as setStudio, toast, view } from "../lib/store";
import { cityOverlaps } from "../viewport/city";
import { Objects } from "./Objects";
import { cx } from "./bits";

export function CityUI() {
  const on = useCity((s) => s.on);
  const city = useCity((s) => s.city);
  const picked = useCity((s) => s.picked);
  const placing = useCity((s) => s.placing);
  const moving = useCity((s) => s.moving);
  const roadMode = useCity((s) => s.roadMode);
  const panelOpen = useCity((s) => s.panelOpen);
  const canUndo = useCity((s) => s.canUndo);

  useEffect(() => {
    const v = view.it;
    if (!on || !v) return;
    v.cityHandlers = {
      isRoadMode: () => useCity.getState().roadMode,
      isPlacingOrMoving: () => !!(useCity.getState().placing || useCity.getState().moving),
      hoverGround: (x, z) => {
        const st = useCity.getState();
        if (!st.city) return;
        if (st.placing) {
          const overlaps = cityOverlaps(st.placing.item, x, z, st.placing.turn, st.city.things, st.city.size);
          void v.setCityGhost(st.placing.item, x, z, st.placing.turn, !overlaps);
        } else if (st.moving) {
          const t = st.city.things.find((q) => q.id === st.moving);
          if (!t) return;
          const overlaps = cityOverlaps(t.item, x, z, t.turn, st.city.things, st.city.size, t.id);
          void v.setCityGhost(t.item, x, z, t.turn, !overlaps);
        }
      },
      tapGround: (x, z) => {
        const st = useCity.getState();
        if (!st.city) return;
        if (st.placing) {
          void place(st.placing.item, x, z, st.placing.turn).then((res) => {
            if (!res) toast("No room there.", true);
            else void v.setCityGhost(null, 0, 0, 0, true);
          });
        } else if (st.moving) {
          void move(st.moving, x, z).then((ok) => {
            if (!ok) toast("No room there.", true);
            else void v.setCityGhost(null, 0, 0, 0, true);
          });
        }
      },
      pickThing: (id) => pickThing(id),
      roadDown: (col, row) => {
        const st = useCity.getState();
        if (!st.city) return null;
        beginRoadStroke();
        const has = st.city.roads.some(([a, b]) => a === col && b === row);
        const target = !has;
        road(col, row, target, true);
        return target;
      },
      roadMove: (col, row, target) => {
        road(col, row, target, true);
      },
    };
    return () => {
      v.cityHandlers = {};
    };
  }, [on]);

  if (!on || !city) return null;

  const pickedThing = picked ? city.things.find((t) => t.id === picked) : null;

  return (
    <>
      <div className="citybar" role="toolbar" aria-label="City tools">
        <button
          className={cx("btn", panelOpen && "y")}
          aria-label="Place"
          aria-pressed={panelOpen}
          onClick={() => setPanelOpen(!panelOpen)}
        >
          <Blocks size={18} />
          <span>Place</span>
        </button>
        <button
          className={cx("btn", roadMode && "o")}
          aria-label="Road"
          aria-pressed={roadMode}
          onClick={toggleRoadMode}
        >
          <Route size={18} />
          <span>Road</span>
        </button>
        <button
          className="btn"
          aria-label="Undo city"
          disabled={!canUndo}
          onClick={() => undo()}
        >
          <Undo2 size={18} />
          <span>Undo</span>
        </button>
        <button
          className="btn r"
          aria-label="Close city"
          onClick={() => void closeCity()}
        >
          <X size={18} />
          <span>Close</span>
        </button>
      </div>

      {(placing || moving || roadMode) && (
        <div className="cityhint">
          <span>
            {placing
              ? `Tap ground: ${placing.title}`
              : moving
                ? "Tap ground to move"
                : "Tap or drag squares for roads"}
          </span>
          {placing && (
            <button className="btn y" aria-label="Turn" onClick={turnPlacing}>
              <RotateCw size={16} />
              <span>Turn</span>
            </button>
          )}
          <button
            className="btn"
            aria-label={roadMode ? "Done" : "Cancel"}
            onClick={() => {
              if (placing) cancelPlace();
              else if (moving) cancelMove();
              else toggleRoadMode();
            }}
          >
            {roadMode ? <Check size={16} /> : <X size={16} />}
            <span>{roadMode ? "Done" : "Cancel"}</span>
          </button>
        </div>
      )}

      {panelOpen && (
        <div className="citydrawer" role="dialog" aria-label="Place in city">
          <header>
            <h3>Place in city</h3>
            <button className="round" aria-label="Close panel" onClick={() => setPanelOpen(false)}>
              <X size={18} />
            </button>
          </header>
          <div className="scroll">
            <button className="btn go big" onClick={() => { setPanelOpen(false); setStudio({ dialog: "kits" }); }}><Search size={17} /><span>All kits</span></button>
            <Objects onPick={(item, title) => startPlace(item, title)} />
          </div>
        </div>
      )}

      {pickedThing && !placing && !moving && !roadMode && (
        <div className="citypick" role="toolbar" aria-label="Thing actions">
          <button className="btn y" aria-label="Turn" onClick={() => turnThing(pickedThing.id)}>
            <RotateCw size={17} />
            <span>Turn</span>
          </button>
          <button className="btn g" aria-label="Move" onClick={() => startMove(pickedThing.id)}>
            <Move size={17} />
            <span>Move</span>
          </button>
          <button
            className="btn o"
            aria-label="Copy"
            onClick={() => startPlace(pickedThing.item, "Copy", pickedThing.turn)}
          >
            <Copy size={17} />
            <span>Copy</span>
          </button>
          <button className="btn r" aria-label="Remove" onClick={() => remove(pickedThing.id)}>
            <Trash2 size={17} />
            <span>Remove</span>
          </button>
          <button className="btn" aria-label="Done" onClick={() => pickThing(null)}>
            <Check size={17} />
          </button>
        </div>
      )}
    </>
  );
}

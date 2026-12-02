// Academy strategy replays (/orderflow/courses.html): the stretch cards and their player.
import { initReveal, motionOff } from "../public/mb.js";
import { initCaseWall } from "./case-wall.js";

initCaseWall({ motionOff });
initReveal(document.querySelector("[data-case-wall]") ?? undefined);

import { Plugin } from "obsidian";
import { CanvasArrows } from "./arrows";
import { CARD_DETAILS_VIEW, CardDetailsView, CanvasDetails } from "./card-details";

export default class CanvasPreview extends Plugin {
  onload() {
    this.registerView(CARD_DETAILS_VIEW, (leaf) => new CardDetailsView(leaf));
    this.addChild(new CanvasArrows(this.app));
    this.addChild(new CanvasDetails(this.app));
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(CARD_DETAILS_VIEW);
  }
}

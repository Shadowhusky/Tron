import type { AIModel } from "../../types";

type Model = Pick<AIModel, "name" | "provider">;

/** Two providers can have a model of the same name. Stars from before this was told apart are only a name. */
const markOf = ({ provider, name }: Model) => `${provider}:${name}`;

export const isStarred = (starred: string[], model: Model) => starred.includes(markOf(model)) || starred.includes(model.name);

/** The stars after a press on the one of this model. */
export const withStar = (starred: string[], model: Model) =>
  isStarred(starred, model) ? starred.filter((one) => one !== markOf(model) && one !== model.name) : [...starred, markOf(model)];

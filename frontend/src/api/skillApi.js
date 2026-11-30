import api from "./axiosInstance";

export const getAllSkills = async () => {
  const response = await api.get("/skills");
  return response.data;
};

export const createSkill = async (name) => {
  const response = await api.post("/skills", { name });
  return response.data;
};

// Daily-life topic packs — curated words for everyday communication
// (wife: 8 new/day on iPhone; also friendly for a new young learner).
// Each pack: 16 entries [word, chinese_definition, example_sentence].
// Adding respects the learner's daily target: one tap adds only enough
// to reach today's target (bonus words stay a choice, never forced);
// the rest of the pack is the queue for following days. Words already
// in the learner's list are skipped (dedupe, case-insensitive).

export const TOPIC_PACKS = [
    { id: "shopping", icon: "🛒", name: "Shopping", zh: "购物", words: [
        ["receipt", "收据", "Can I have a receipt, please?"],
        ["discount", "折扣", "There is a discount on shoes today."],
        ["cashier", "收银员", "The cashier gave me my change."],
        ["change", "找零；零钱", "Keep the change, thank you."],
        ["expensive", "贵的", "This bag is too expensive."],
        ["cheap", "便宜的", "These apples are cheap today."],
        ["size", "尺码；大小", "Do you have a smaller size?"],
        ["try on", "试穿", "Can I try on this jacket?"],
        ["refund", "退款", "I would like a refund, please."],
        ["exchange", "换货；交换", "Can I exchange this for a blue one?"],
        ["on sale", "打折出售", "The coats are on sale this week."],
        ["checkout", "结账处", "The checkout is near the door."],
        ["basket", "购物篮", "Put the milk in the basket."],
        ["price tag", "价签", "The price tag says ten dollars."],
        ["sold out", "售罄", "Sorry, the bread is sold out."],
        ["gift wrap", "包装礼品；礼品包装", "Could you gift wrap this, please?"],
    ]},
    { id: "food", icon: "🍜", name: "Food & Restaurant", zh: "食物与餐馆", words: [
        ["menu", "菜单", "Could we see the menu, please?"],
        ["order", "点菜；订单", "I would like to order the soup."],
        ["spicy", "辣的", "Is this dish spicy?"],
        ["delicious", "美味的", "The noodles are delicious."],
        ["bill", "账单", "Can we have the bill, please?"],
        ["tip", "小费", "We left a tip for the server."],
        ["reservation", "预订", "I have a reservation for two."],
        ["takeout", "外卖", "We ordered takeout for dinner."],
        ["ingredient", "配料", "Peanut is an ingredient in this sauce."],
        ["allergy", "过敏", "I have a peanut allergy."],
        ["breakfast", "早餐", "Breakfast is at seven o'clock."],
        ["dessert", "甜点", "Would you like dessert after dinner?"],
        ["hungry", "饿的", "The children are hungry after school."],
        ["thirsty", "渴的", "I am thirsty; may I have some water?"],
        ["recipe", "食谱", "This recipe is easy to follow."],
        ["fresh", "新鲜的", "The fish is very fresh today."],
    ]},
    { id: "school", icon: "🏫", name: "School", zh: "学校", words: [
        ["homework", "家庭作业", "He finished his homework before dinner."],
        ["teacher", "老师", "The teacher is very kind."],
        ["classmate", "同学", "My classmate sits beside me."],
        ["backpack", "书包", "Put your lunch in your backpack."],
        ["library", "图书馆", "We read books in the library."],
        ["recess", "课间休息", "Children play outside at recess."],
        ["principal", "校长", "The principal welcomed the new students."],
        ["report card", "成绩单", "Her report card was excellent."],
        ["field trip", "校外活动", "The class went on a field trip to the farm."],
        ["absent", "缺席的", "She was absent because she was sick."],
        ["permission", "许可", "You need permission to leave early."],
        ["schedule", "日程表", "My schedule starts with math at nine."],
        ["subject", "科目", "Math is his favourite subject."],
        ["pencil case", "铅笔盒", "My pencil case is in my desk."],
        ["lunchbox", "午餐盒", "He forgot his lunchbox at home."],
        ["pick up", "接（孩子）", "I pick up my son at three o'clock."],
    ]},
    { id: "doctor", icon: "🏥", name: "Doctor & Health", zh: "医生与健康", words: [
        ["appointment", "预约", "I have a doctor's appointment tomorrow."],
        ["fever", "发烧", "She has a fever and needs rest."],
        ["cough", "咳嗽", "He has a bad cough."],
        ["headache", "头痛", "I have a headache today."],
        ["medicine", "药", "Take this medicine twice a day."],
        ["pharmacy", "药房", "The pharmacy is next to the clinic."],
        ["prescription", "处方", "The doctor wrote a prescription."],
        ["sore throat", "喉咙痛", "Warm tea helps a sore throat."],
        ["stomachache", "胃痛", "He stayed home with a stomachache."],
        ["dizzy", "头晕的", "I feel dizzy when I stand up."],
        ["bandage", "绷带", "Put a bandage on the cut."],
        ["vaccination", "疫苗接种", "The baby needs a vaccination."],
        ["healthy", "健康的", "Eating vegetables keeps you healthy."],
        ["rest", "休息", "You should rest for two days."],
        ["emergency", "紧急情况", "Call 911 in an emergency."],
        ["insurance", "保险", "Do you have health insurance?"],
    ]},
    { id: "weather", icon: "🌦️", name: "Weather", zh: "天气", words: [
        ["sunny", "晴朗的", "It is sunny and warm today."],
        ["cloudy", "多云的", "Tomorrow will be cloudy."],
        ["raincoat", "雨衣", "Wear your raincoat; it is raining."],
        ["umbrella", "雨伞", "I forgot my umbrella at home."],
        ["snowfall", "降雪", "Heavy snowfall closed the road."],
        ["windy", "有风的", "It is windy by the ocean."],
        ["foggy", "有雾的", "Drive slowly when it is foggy."],
        ["temperature", "温度", "The temperature drops at night."],
        ["forecast", "天气预报", "The forecast says rain on Friday."],
        ["thunder", "雷声", "The thunder scared the dog."],
        ["lightning", "闪电", "Lightning lit up the sky."],
        ["rainbow", "彩虹", "A rainbow appeared after the rain."],
        ["frost", "霜", "Frost covered the grass this morning."],
        ["humid", "潮湿的", "Summer days can feel humid."],
        ["season", "季节", "Autumn is my favourite season."],
        ["degrees", "度（温度）", "It is twenty degrees today."],
    ]},
    { id: "transport", icon: "🚌", name: "Transport", zh: "交通出行", words: [
        ["bus stop", "公交站", "The bus stop is across the street."],
        ["ticket", "票", "Buy a ticket before you board."],
        ["driver", "司机", "The driver waited for us."],
        ["traffic", "交通；车流", "Traffic is slow this morning."],
        ["crosswalk", "人行横道", "Use the crosswalk to cross safely."],
        ["parking", "停车", "Parking is free on Sundays."],
        ["gas station", "加油站", "We stopped at a gas station."],
        ["seatbelt", "安全带", "Please wear your seatbelt."],
        ["ferry", "渡轮", "The ferry goes to Vancouver."],
        ["airport", "机场", "We arrived at the airport early."],
        ["luggage", "行李", "Her luggage is very heavy."],
        ["delay", "延误", "The flight has a one-hour delay."],
        ["direction", "方向", "Which way is the station?"],
        ["corner", "拐角", "Turn left at the corner."],
        ["bridge", "桥", "The bridge crosses the river."],
        ["sidewalk", "人行道", "Walk on the sidewalk, please."],
    ]},
    { id: "home", icon: "🏠", name: "Home", zh: "家里", words: [
        ["kitchen", "厨房", "Mom is cooking in the kitchen."],
        ["laundry", "要洗的衣物；洗衣", "I do laundry on Saturdays."],
        ["garbage", "垃圾", "Take out the garbage, please."],
        ["recycling", "回收物", "Put bottles in the recycling bin."],
        ["neighbour", "邻居", "Our neighbour is very friendly."],
        ["landlord", "房东", "The landlord fixed the sink."],
        ["rent", "租金", "Rent is due on the first of the month."],
        ["heater", "取暖器", "Turn on the heater; it is cold."],
        ["blanket", "毯子", "She wrapped herself in a blanket."],
        ["curtain", "窗帘", "Open the curtain to let light in."],
        ["vacuum", "吸尘器；吸尘", "Please vacuum the living room."],
        ["garden hose", "花园水管", "Use the garden hose to water plants."],
        ["key", "钥匙", "I left my key on the table."],
        ["doorbell", "门铃", "Someone rang the doorbell."],
        ["stairs", "楼梯", "Be careful on the stairs."],
        ["basement", "地下室", "The boxes are in the basement."],
    ]},
    { id: "work", icon: "💼", name: "Work & Phrases", zh: "工作与常用语", words: [
        ["meeting", "会议", "The meeting starts at ten."],
        ["schedule", "安排；日程", "Can we schedule a call tomorrow?"],
        ["deadline", "截止日期", "The deadline is Friday."],
        ["colleague", "同事", "My colleague helped me today."],
        ["manager", "经理", "Please ask the manager first."],
        ["email", "电子邮件", "I sent you an email this morning."],
        ["break", "休息时间", "We take a break at noon."],
        ["overtime", "加班", "He worked overtime last night."],
        ["salary", "工资", "Her salary is paid monthly."],
        ["interview", "面试", "The interview went very well."],
        ["excuse me", "打扰一下", "Excuse me, where is the washroom?"],
        ["thank you very much", "非常感谢", "Thank you very much for your help."],
        ["could you repeat that", "能再说一遍吗", "Could you repeat that, please?"],
        ["I don't understand", "我不明白", "Sorry, I don't understand."],
        ["how much is this", "这个多少钱", "How much is this, please?"],
        ["see you later", "回头见", "See you later, take care!"],
    ]},
];

export function packById(id) {
    return ALL_PACKS.find((p) => p.id === id) || null;
}

/** Entries of a pack not yet in the learner's word list. */
export function remainingEntries(pack, existingWordsLower) {
    return pack.words.filter(([w]) => !existingWordsLower.has(w.toLowerCase()));
}

/**
 * How many to add in one tap: enough to reach today's target, at least
 * 1 if target already met only when the learner explicitly asks for
 * bonus (allowBonus). Never more than remain in the pack.
 */
export function addCountForToday({ addedToday, target, remaining, allowBonus = false }) {
    if (remaining <= 0) return 0;
    const need = Math.max(0, target - addedToday);
    if (need > 0) return Math.min(need, remaining);
    return allowBonus ? Math.min(target, remaining) : 0;
}

// ---- Grade 7 word library (son: 15/day, AI-picked random topics) ----
// Sources: Academic Core is curated from Coxhead's Academic Word List
// (AWL, 570 word families, sublists 1-2, frequency-ordered); subject
// packs follow BC Grade 7 themes (science, math, ELA, social studies)
// plus fun topics. Each pack is 30 words = 2 days at 15/day (Academic
// Core 60 = 4 days). Same add/dedupe/queue rules as daily-life packs.
TOPIC_PACKS.forEach((p) => { p.group = "daily"; p.level = "Daily life"; p.source = "Curated daily-life words"; });

export const GRADE7_PACKS = [
    { id: "grade7-academic", icon: "🎓", name: "Academic Core", zh: "学术核心词", group: "grade7", level: "Grade 7 · AWL 1-2", source: "Coxhead Academic Word List (570 families)", words: [
        ["analyse", "分析", "Analyse the results before you write your conclusion."],
        ["approach", "方法；接近", "Try a different approach to solve the problem."],
        ["assess", "评估", "Teachers assess our projects with a rubric."],
        ["assume", "假设；认为", "Do not assume the answer; check the evidence."],
        ["authority", "权威；权力", "The principal has authority over school rules."],
        ["available", "可获得的", "This book is available in the library."],
        ["benefit", "益处", "Reading every day has many benefits."],
        ["concept", "概念", "Gravity is an important science concept."],
        ["consist", "由…组成", "Water consists of hydrogen and oxygen."],
        ["context", "语境；背景", "Use context clues to guess the word's meaning."],
        ["create", "创造", "Students create posters for the science fair."],
        ["data", "数据", "We collected data from our experiment."],
        ["define", "下定义", "Define each key term in your own words."],
        ["derive", "得出；源于", "We can derive the answer from the graph."],
        ["distribute", "分发；分布", "Please distribute the worksheets to the class."],
        ["economy", "经济", "Tourism helps the local economy."],
        ["environment", "环境", "We must protect the environment."],
        ["establish", "建立；确立", "The town was established in 1862."],
        ["estimate", "估计", "Estimate the answer before you calculate."],
        ["evidence", "证据", "Use evidence from the text to support your idea."],
        ["factor", "因素", "Weather was a factor in the delay."],
        ["finance", "财政；资金", "The club needs finance for new equipment."],
        ["formula", "公式", "Use the formula to find the area."],
        ["function", "功能；函数", "The function of roots is to absorb water."],
        ["identify", "识别；确定", "Identify the main idea of the paragraph."],
        ["indicate", "表明；指示", "Dark clouds indicate rain is coming."],
        ["individual", "个人；个体的", "Each individual student has a locker."],
        ["interpret", "解释；理解", "Interpret the chart for your partner."],
        ["involve", "涉及；包括", "The project involves teamwork and research."],
        ["issue", "问题；议题", "Plastic waste is a serious issue."],
        ["legal", "法律的；合法的", "It is legal to ride a bike on this path."],
        ["major", "主要的；重大的", "The major cause was heavy rain."],
        ["method", "方法", "Which method did you use to solve it?"],
        ["occur", "发生", "Earthquakes occur along fault lines."],
        ["percent", "百分之…", "Fifty percent of the class passed."],
        ["period", "时期；一节课", "We have science in the second period."],
        ["policy", "政策；规定", "The school policy bans phones in class."],
        ["principle", "原则；原理", "The principle of fairness guides our rules."],
        ["proceed", "继续进行", "Proceed to the next question when ready."],
        ["process", "过程；处理", "Photosynthesis is a process in plants."],
        ["require", "需要；要求", "This experiment requires safety glasses."],
        ["research", "研究；调查", "Do research before writing your report."],
        ["respond", "回应", "Respond to the question in a full sentence."],
        ["role", "角色；作用", "Bees play an important role in nature."],
        ["section", "部分；章节", "Read the first section of the article."],
        ["significant", "重要的；显著的", "There was a significant change in temperature."],
        ["similar", "相似的", "These two triangles are similar."],
        ["source", "来源", "Cite your source at the end of the report."],
        ["specific", "具体的；特定的", "Give a specific example, not a general one."],
        ["structure", "结构", "The structure of the bridge is very strong."],
        ["theory", "理论", "Our theory was supported by the results."],
        ["vary", "变化；不同", "Prices vary from store to store."],
        ["achieve", "实现；达到", "You can achieve your goal with practice."],
        ["affect", "影响", "Lack of sleep can affect your memory."],
        ["appropriate", "合适的", "Wear appropriate clothing for the hike."],
        ["aspect", "方面", "Consider every aspect of the problem."],
        ["category", "类别", "Sort the animals into the correct category."],
        ["community", "社区", "Our community built a new playground."],
        ["conclude", "得出结论", "We conclude that plants need sunlight."],
        ["consequence", "后果；结果", "Every action has a consequence."],
    ]},
    { id: "grade7-science", icon: "🔬", name: "Science", zh: "科学", group: "grade7", level: "Grade 7 · BC Science", source: "BC Grade 7 science themes", words: [
        ["hypothesis", "假设", "Our hypothesis is that seeds grow faster in light."],
        ["variable", "变量", "Change only one variable in the experiment."],
        ["experiment", "实验", "We did an experiment with magnets."],
        ["observation", "观察", "Write your observation in the lab book."],
        ["conclusion", "结论", "The conclusion matched our hypothesis."],
        ["cell", "细胞", "A cell is the smallest unit of life."],
        ["organism", "生物体", "Every organism needs energy to live."],
        ["ecosystem", "生态系统", "A pond is a small ecosystem."],
        ["photosynthesis", "光合作用", "Plants make food by photosynthesis."],
        ["gravity", "重力", "Gravity pulls objects toward Earth."],
        ["friction", "摩擦力", "Friction slows the sled on the snow."],
        ["density", "密度", "Oil floats because its density is lower than water's."],
        ["mass", "质量", "Measure the mass with a balance."],
        ["energy", "能量", "Food gives your body energy."],
        ["force", "力", "A push or pull is a force."],
        ["motion", "运动", "The motion of the pendulum is regular."],
        ["atom", "原子", "An atom is too small to see."],
        ["molecule", "分子", "A water molecule has three atoms."],
        ["chemical", "化学的；化学品", "Burning wood is a chemical change."],
        ["solution", "溶液；解决方法", "Salt dissolved to make a solution."],
        ["acid", "酸", "Lemon juice contains acid."],
        ["evaporation", "蒸发", "Evaporation turns liquid water into vapour."],
        ["condensation", "凝结", "Condensation forms drops on a cold glass."],
        ["habitat", "栖息地", "The wetland is a habitat for frogs."],
        ["adaptation", "适应（特征）", "Thick fur is an adaptation for cold weather."],
        ["species", "物种", "Many species live in the rainforest."],
        ["predator", "捕食者", "The owl is a predator of mice."],
        ["prey", "猎物", "Rabbits are prey for foxes."],
        ["temperature scale", "温标", "Celsius is a temperature scale."],
        ["microscope", "显微镜", "Use a microscope to see the cells."],
    ]},
    { id: "grade7-math", icon: "📐", name: "Math", zh: "数学", group: "grade7", level: "Grade 7 · BC Math", source: "BC Grade 7 math themes", words: [
        ["fraction", "分数", "One half is a fraction."],
        ["decimal", "小数", "Write the answer as a decimal."],
        ["ratio", "比；比率", "The ratio of cats to dogs is two to one."],
        ["proportion", "比例", "Use a proportion to scale the recipe."],
        ["integer", "整数", "Negative three is an integer."],
        ["equation", "方程", "Solve the equation for x."],
        ["expression", "表达式", "Simplify the expression first."],
        ["coefficient", "系数", "In 3x, the coefficient is three."],
        ["perimeter", "周长", "Find the perimeter of the rectangle."],
        ["circumference", "圆周长", "The circumference goes around the circle."],
        ["diameter", "直径", "The diameter passes through the centre."],
        ["radius", "半径", "The radius is half the diameter."],
        ["angle", "角；角度", "A right angle measures ninety degrees."],
        ["triangle", "三角形", "The triangle has three sides."],
        ["quadrilateral", "四边形", "A square is a quadrilateral."],
        ["probability", "概率", "The probability of heads is one half."],
        ["average", "平均数", "The average score was eighty."],
        ["median", "中位数", "The median is the middle value."],
        ["mode", "众数", "The mode is the number that appears most."],
        ["range", "范围；极差", "The range is the difference between max and min."],
        ["coordinate", "坐标", "Plot each coordinate on the grid."],
        ["axis", "轴", "Label the x-axis and y-axis."],
        ["exponent", "指数", "In two cubed, the exponent is three."],
        ["square root", "平方根", "The square root of nine is three."],
        ["surface area", "表面积", "Find the surface area of the box."],
        ["symmetry", "对称", "A butterfly shows symmetry."],
        ["transformation", "变换（平移/旋转等）", "A slide is a transformation."],
        ["negative", "负的", "The temperature was negative five."],
        ["volume", "体积", "Calculate the volume of the prism."],
        ["parallel", "平行的", "Parallel lines never meet."],
    ]},
    { id: "grade7-social", icon: "🏛️", name: "Social Studies & History", zh: "社会与历史", group: "grade7", level: "Grade 7 · BC Socials", source: "BC Grade 7 social studies themes", words: [
        ["civilization", "文明", "Ancient Egypt was a great civilization."],
        ["ancient", "古代的", "We studied ancient Rome this term."],
        ["empire", "帝国", "The empire ruled many lands."],
        ["dynasty", "朝代", "The Tang dynasty lasted almost 300 years."],
        ["artifact", "文物；人工制品", "The museum displays an ancient artifact."],
        ["archaeology", "考古学", "Archaeology helps us learn about the past."],
        ["culture", "文化", "Food is part of every culture."],
        ["tradition", "传统", "It is a tradition to share a meal together."],
        ["government", "政府", "The government builds roads and schools."],
        ["democracy", "民主", "In a democracy, citizens vote."],
        ["constitution", "宪法", "The constitution protects our rights."],
        ["citizen", "公民", "Every citizen can vote at eighteen."],
        ["rights", "权利", "Children have rights to education and safety."],
        ["responsibility", "责任", "It is your responsibility to be on time."],
        ["treaty", "条约", "The two nations signed a treaty."],
        ["colony", "殖民地", "Canada was once a British colony."],
        ["revolution", "革命", "The revolution changed the government."],
        ["migration", "迁移；迁徙", "Migration brought new families to the city."],
        ["settlement", "定居点；聚落", "The settlement grew beside the river."],
        ["Indigenous", "原住民的", "Indigenous peoples have lived here for thousands of years."],
        ["heritage", "遗产；传统", "We celebrate our heritage with music and food."],
        ["timeline", "时间线", "Make a timeline of the events."],
        ["primary source", "一手史料", "A diary is a primary source."],
        ["perspective", "观点；视角", "Consider the event from another perspective."],
        ["conflict", "冲突", "The conflict lasted for many years."],
        ["alliance", "联盟", "The alliance protected both countries."],
        ["territory", "领土；地区", "Yukon is a territory of Canada."],
        ["trade route", "贸易路线", "The Silk Road was a famous trade route."],
        ["monument", "纪念碑", "The monument honours the soldiers."],
        ["independence", "独立", "The country gained independence in 1947."],
    ]},
    { id: "grade7-geography", icon: "🌍", name: "Geography & Earth", zh: "地理与地球", group: "grade7", level: "Grade 7 · Earth science", source: "BC Grade 7 themes + earth science", words: [
        ["continent", "大陆；洲", "Asia is the largest continent."],
        ["latitude", "纬度", "Latitude measures distance from the equator."],
        ["longitude", "经度", "Longitude measures distance east or west of the prime meridian."],
        ["equator", "赤道", "The equator circles the middle of Earth."],
        ["hemisphere", "半球", "Canada is in the northern hemisphere."],
        ["climate", "气候", "Victoria has a mild climate."],
        ["erosion", "侵蚀", "Erosion wears away the river bank."],
        ["glacier", "冰川", "The glacier moves very slowly."],
        ["volcano", "火山", "The volcano erupted with ash and lava."],
        ["earthquake", "地震", "The earthquake shook the buildings."],
        ["tectonic plate", "构造板块", "A tectonic plate moves a few centimetres a year."],
        ["landform", "地貌", "A mountain is a landform."],
        ["watershed", "流域", "Rain in a watershed drains to the same river."],
        ["coastline", "海岸线", "BC has a long coastline."],
        ["peninsula", "半岛", "The peninsula is surrounded by water on three sides."],
        ["desert", "沙漠", "Few plants grow in the desert."],
        ["rainforest", "雨林", "The rainforest is home to many species."],
        ["tundra", "冻原", "The tundra is cold and treeless."],
        ["mineral", "矿物", "Quartz is a common mineral."],
        ["fossil", "化石", "We found a fossil in the rock."],
        ["atmosphere", "大气层", "The atmosphere protects Earth from radiation."],
        ["precipitation", "降水", "Rain and snow are precipitation."],
        ["drought", "干旱", "The drought dried up the lake."],
        ["flood", "洪水", "The flood covered the road."],
        ["biodiversity", "生物多样性", "Biodiversity keeps ecosystems healthy."],
        ["conservation", "保护（自然）", "Conservation protects wildlife and habitats."],
        ["valley", "山谷", "The river flows through the valley."],
        ["plateau", "高原", "The plateau is flat and high."],
        ["delta", "三角洲", "The river delta is rich farmland."],
        ["canyon", "峡谷", "The canyon walls are steep and red."],
    ]},
    { id: "grade7-space", icon: "🚀", name: "Space", zh: "太空", group: "grade7", level: "Grade 7 · Fun topic", source: "Fun topic pack", words: [
        ["orbit", "轨道；绕轨运行", "The Moon is in orbit around Earth."],
        ["planet", "行星", "Mars is the fourth planet from the Sun."],
        ["solar system", "太阳系", "Our solar system has eight planets."],
        ["asteroid", "小行星", "An asteroid is a rocky object in space."],
        ["comet", "彗星", "The comet has a bright tail."],
        ["meteor", "流星", "A meteor streaked across the sky."],
        ["telescope", "望远镜", "We saw Saturn through a telescope."],
        ["astronaut", "宇航员", "The astronaut floated in the space station."],
        ["satellite", "卫星", "A satellite sends weather photos to Earth."],
        ["galaxy", "星系", "The Milky Way is our galaxy."],
        ["universe", "宇宙", "The universe is still expanding."],
        ["lunar", "月球的", "A lunar eclipse darkens the Moon."],
        ["solar eclipse", "日食", "Never look directly at a solar eclipse."],
        ["constellation", "星座", "Orion is a winter constellation."],
        ["rotation", "自转；旋转", "Earth's rotation causes day and night."],
        ["weightlessness", "失重状态", "Astronauts experience weightlessness in orbit."],
        ["radiation", "辐射", "The Sun sends radiation to Earth."],
        ["probe", "探测器", "The probe travelled to Jupiter."],
        ["rover", "漫游车；探测车", "The rover collected rock samples on Mars."],
        ["launch", "发射", "The launch was delayed by wind."],
        ["mission", "任务", "The mission lasted six months."],
        ["crater", "陨石坑；火山口", "The Moon is covered with craters."],
        ["nebula", "星云", "A nebula is a cloud of gas and dust."],
        ["dwarf planet", "矮行星", "Pluto is a dwarf planet."],
        ["moon phase", "月相", "The moon phase changes each week."],
        ["star", "恒星；星星", "The Sun is a star."],
        ["black hole", "黑洞", "A black hole has extremely strong gravity."],
        ["space station", "空间站", "Astronauts live on the space station."],
        ["rocket", "火箭", "The rocket lifted off at dawn."],
        ["astronomy", "天文学", "Astronomy is the study of space."],
    ]},
    { id: "grade7-ocean", icon: "🌊", name: "Ocean & Nature", zh: "海洋与自然", group: "grade7", level: "Grade 7 · BC coast", source: "BC coast + nature themes", words: [
        ["coral reef", "珊瑚礁", "Fish hide in the coral reef."],
        ["kelp", "巨藻", "Kelp forests shelter young fish."],
        ["plankton", "浮游生物", "Some whales eat tiny plankton."],
        ["camouflage", "伪装；保护色", "The octopus uses camouflage to hide."],
        ["hibernation", "冬眠", "Bears sleep through hibernation."],
        ["nocturnal", "夜行性的", "Owls are nocturnal hunters."],
        ["endangered", "濒危的", "The red panda is an endangered animal."],
        ["extinct", "灭绝的", "Dinosaurs are extinct."],
        ["wetland", "湿地", "The wetland filters the water."],
        ["estuary", "河口；入海口", "Salmon gather in the estuary."],
        ["shoreline", "海岸线；水边", "We walked along the shoreline."],
        ["salinity", "盐度", "Ocean salinity is about 35 parts per thousand."],
        ["oyster", "牡蛎；生蚝", "An oyster filters seawater as it feeds."],
        ["salmon", "三文鱼；鲑鱼", "Salmon swim upstream to spawn."],
        ["canopy", "树冠层", "Birds nest in the forest canopy."],
        ["pollinator", "传粉者", "Bees are important pollinators."],
        ["decomposer", "分解者", "Fungi are decomposers in the forest."],
        ["food chain", "食物链", "Grass, rabbit, fox: that is a food chain."],
        ["tide pool", "潮汐池", "Starfish live in the tide pool."],
        ["barnacle", "藤壶", "A barnacle sticks to the rock."],
        ["seaweed", "海藻", "Seaweed washed up on the beach."],
        ["current", "水流；洋流", "The current carried the boat downstream."],
        ["wave", "波浪", "A big wave splashed over the dock."],
        ["tide", "潮汐", "Check the tide before harvesting oysters."],
        ["forest floor", "森林地面", "Mushrooms grow on the forest floor."],
        ["seedling", "幼苗", "The seedling needs water and light."],
        ["wildlife", "野生动物", "Please do not feed the wildlife."],
        ["meadow", "草地；草甸", "Wildflowers cover the meadow."],
        ["stream", "小溪", "Trout live in the cold stream."],
        ["beaver dam", "海狸坝", "The beaver dam slowed the creek."],
    ]},
    { id: "grade7-tech", icon: "🤖", name: "Technology & Engineering", zh: "科技与工程", group: "grade7", level: "Grade 7 · ADST", source: "BC ADST / engineering themes", words: [
        ["design", "设计", "Design a bridge that holds one kilogram."],
        ["prototype", "原型；样机", "Test the prototype and improve it."],
        ["engineer", "工程师", "An engineer solves problems by designing."],
        ["material", "材料", "Choose a strong, light material."],
        ["circuit", "电路", "The circuit needs a battery and a bulb."],
        ["sensor", "传感器", "The sensor detects light."],
        ["robot", "机器人", "Our robot follows the black line."],
        ["algorithm", "算法", "An algorithm is a step-by-step plan."],
        ["device", "设备；装置", "This device measures temperature."],
        ["battery", "电池", "The battery powers the motor."],
        ["solar panel", "太阳能板", "The solar panel charges the battery."],
        ["load", "负载；荷载", "The bridge must carry a heavy load."],
        ["lever", "杠杆", "A lever helps lift heavy rocks."],
        ["pulley", "滑轮", "A pulley changes the direction of a pull."],
        ["gear", "齿轮", "Gears can make wheels turn faster."],
        ["insulation", "绝缘；保温材料", "Insulation keeps the house warm."],
        ["conductor", "导体", "Copper is a good conductor of electricity."],
        ["renewable", "可再生的", "Wind is a renewable energy source."],
        ["invention", "发明", "The light bulb was a famous invention."],
        ["innovation", "创新", "Innovation improves old designs."],
        ["blueprint", "蓝图；设计图", "Follow the blueprint to build the model."],
        ["program", "程序；编程", "Program the robot to turn left."],
        ["debug", "调试；排错", "Debug the code until it works."],
        ["motor", "电动机；马达", "The motor spins the wheels."],
        ["wheel and axle", "轮轴", "A wheel and axle is a simple machine."],
        ["safety", "安全", "Safety comes first in the workshop."],
        ["improve", "改进", "How can we improve our design?"],
        ["load test", "负载测试", "The load test showed a weak joint."],
        ["joint", "连接处；关节", "Glue each joint firmly."],
        ["model", "模型", "Build a model before the real bridge."],
    ]},
    { id: "grade7-literature", icon: "📚", name: "Literature & Words", zh: "文学与词汇", group: "grade7", level: "Grade 7 · BC ELA", source: "BC Grade 7 ELA themes", words: [
        ["narrator", "叙述者", "The narrator tells the story."],
        ["character", "人物；角色", "The main character is brave."],
        ["setting", "背景；场景", "The setting is a small coastal town."],
        ["plot", "情节", "The plot twists at the end."],
        ["theme", "主题", "The theme is friendship and courage."],
        ["genre", "体裁；类型", "Mystery is my favourite genre."],
        ["fiction", "虚构作品", "This story is fiction, not real."],
        ["nonfiction", "非虚构作品", "The science book is nonfiction."],
        ["biography", "传记", "She wrote a biography of the artist."],
        ["poetry", "诗歌", "We read poetry every Friday."],
        ["stanza", "诗节", "This stanza has four lines."],
        ["metaphor", "隐喻", "\"Time is a thief\" is a metaphor."],
        ["simile", "明喻", "\"As brave as a lion\" is a simile."],
        ["personification", "拟人", "Personification gives objects human traits."],
        ["imagery", "意象；形象描写", "The imagery helps us picture the storm."],
        ["dialogue", "对话", "Dialogue shows what characters say."],
        ["chapter", "章节", "Finish chapter three tonight."],
        ["author", "作者", "The author signed my book."],
        ["vocabulary", "词汇", "Reading builds your vocabulary."],
        ["synonym", "同义词", "\"Big\" and \"large\" are synonyms."],
        ["antonym", "反义词", "\"Hot\" and \"cold\" are antonyms."],
        ["prefix", "前缀", "The prefix \"un-\" means not."],
        ["suffix", "后缀", "The suffix \"-less\" means without."],
        ["root word", "词根", "The root word helps you guess meaning."],
        ["inference", "推断", "Make an inference from the clues."],
        ["summary", "摘要；总结", "Write a summary of the article."],
        ["prediction", "预测", "My prediction is the hero will return."],
        ["climax", "高潮", "The climax is the most exciting part."],
        ["foreshadowing", "伏笔", "Foreshadowing hints at what will happen."],
        ["point of view", "叙事视角", "The story uses first-person point of view."],
    ]},
    { id: "grade7-sports", icon: "🏆", name: "Sports & Adventure", zh: "运动与冒险", group: "grade7", level: "Grade 7 · Fun topic", source: "Fun topic pack", words: [
        ["athlete", "运动员", "The athlete trained every morning."],
        ["tournament", "锦标赛", "Our team won the tournament."],
        ["champion", "冠军", "She became the chess champion."],
        ["endurance", "耐力", "Running builds endurance."],
        ["strength", "力量", "Climbing needs arm strength."],
        ["balance", "平衡", "Balance is important in gymnastics."],
        ["coordination", "协调性", "Juggling improves coordination."],
        ["strategy", "策略", "Our strategy is to pass quickly."],
        ["teamwork", "团队合作", "Teamwork helped us win."],
        ["referee", "裁判", "The referee blew the whistle."],
        ["penalty", "罚球；处罚", "A foul in the penalty area led to a penalty kick."],
        ["goalkeeper", "守门员", "The goalkeeper saved the shot."],
        ["sprint", "短跑；冲刺", "He won the hundred-metre sprint."],
        ["marathon", "马拉松", "A marathon is about 42 kilometres."],
        ["climbing", "攀岩；攀登", "Climbing requires focus and courage."],
        ["hiking", "徒步", "We went hiking in the mountains."],
        ["camping", "露营", "Camping under the stars is fun."],
        ["kayaking", "皮划艇", "Kayaking is popular on the coast."],
        ["snowboarding", "单板滑雪", "Snowboarding takes practice and balance."],
        ["cycling", "骑行", "Cycling to school is healthy."],
        ["diving", "跳水；潜水", "Diving into the pool is exciting."],
        ["archery", "射箭", "Archery requires a steady hand."],
        ["fencing", "击剑", "Fencing is a fast, graceful sport."],
        ["gymnastics", "体操", "Gymnastics builds strength and balance."],
        ["martial arts", "武术", "Martial arts teach respect and discipline."],
        ["adventure", "冒险", "Every hike is a new adventure."],
        ["challenge", "挑战", "The steep trail was a challenge."],
        ["victory", "胜利", "The team celebrated their victory."],
        ["defeat", "失败；击败", "They accepted defeat with good sportsmanship."],
        ["sportsmanship", "体育精神", "Good sportsmanship means respecting opponents."],
    ]},
];



// ---- Later-grades pathway: Grade 8, Grade 9-10, AWL sublists 3-5 ----
// Same sources: BC subject themes by grade; AWL packs curated from
// Coxhead's Academic Word List sublists 3, 4 and 5 (frequency-ordered).
export const PATHWAY_PACKS = [
    { id: "grade8-science", icon: "🧫", name: "Grade 8 Science", zh: "八年级科学", group: "grade8", level: "Grade 8 · BC Science", source: "BC Grade 8 science themes", words: [
        ["immune system", "免疫系统", "The immune system fights germs."],
        ["virus", "病毒", "A virus can make you sick."],
        ["bacteria", "细菌", "Some bacteria help us digest food."],
        ["reflection", "反射", "Reflection in a mirror creates a virtual image."],
        ["refraction", "折射", "Refraction bends light in water."],
        ["lens", "透镜", "A lens can focus light."],
        ["frequency", "频率", "Higher frequency means a higher pitch."],
        ["amplitude", "振幅", "A larger amplitude makes a sound louder."],
        ["pressure", "压强；压力", "Pressure increases deep underwater."],
        ["fluid", "流体", "Water and air are both fluids."],
        ["viscosity", "黏度", "Honey has high viscosity."],
        ["buoyancy", "浮力", "Buoyancy keeps the boat afloat."],
        ["hydraulic", "液压的", "Hydraulic brakes use fluid pressure."],
        ["kinetic energy", "动能", "A moving car has kinetic energy."],
        ["potential energy", "势能", "A stretched elastic has potential energy."],
        ["thermal", "热的", "Thermal energy moves from hot to cold."],
        ["food web", "食物网", "A food web links many food chains."],
        ["nutrient", "营养素", "Plants absorb nutrients from soil."],
        ["carbon cycle", "碳循环", "The carbon cycle moves carbon through nature."],
        ["greenhouse gas", "温室气体", "Carbon dioxide is a greenhouse gas."],
        ["fossil fuel", "化石燃料", "Coal is a fossil fuel."],
        ["subduction", "俯冲", "Subduction pushes one plate under another."],
        ["magma", "岩浆", "Magma rises beneath the volcano."],
        ["lava", "熔岩", "Lava flowed down the mountain."],
        ["sediment", "沉积物", "Sediment settles at the river bottom."],
        ["weathering", "风化", "Weathering breaks rocks into smaller pieces."],
        ["deposition", "沉积作用", "Deposition builds up sandbars."],
        ["plate boundary", "板块边界", "Earthquakes happen at a plate boundary."],
        ["optics", "光学", "Optics is the study of light."],
        ["immune", "免疫的", "Vaccines help you become immune."],
    ]},
    { id: "grade8-math", icon: "📏", name: "Grade 8 Math", zh: "八年级数学", group: "grade8", level: "Grade 8 · BC Math", source: "BC Grade 8 math themes", words: [
        ["Pythagorean theorem", "勾股定理", "Use the Pythagorean theorem for right triangles."],
        ["hypotenuse", "斜边", "The hypotenuse is the longest side."],
        ["perfect square", "完全平方数", "Sixteen is a perfect square."],
        ["interest", "利息", "The bank pays interest on savings."],
        ["rate", "速率；费率", "The rate is sixty kilometres per hour."],
        ["unit rate", "单位费率", "Find the unit rate per apple."],
        ["linear equation", "线性方程", "Graph the linear equation."],
        ["slope", "斜率", "Slope measures steepness."],
        ["intercept", "截距", "The line crosses at the y-intercept."],
        ["scientific notation", "科学记数法", "Write the number in scientific notation."],
        ["prism", "棱柱", "A triangular prism has five faces."],
        ["cylinder", "圆柱", "A can is shaped like a cylinder."],
        ["histogram", "直方图", "The histogram shows the score ranges."],
        ["scatter plot", "散点图", "A scatter plot shows relationships in data."],
        ["outlier", "离群值", "One outlier changed the average."],
        ["tax", "税", "Sales tax is added at the checkout."],
        ["tip percentage", "小费百分比", "Calculate the tip percentage for the meal."],
        ["discount", "折扣", "The discount is twenty percent off."],
        ["ratio table", "比率表", "Use a ratio table to scale up."],
        ["two-step equation", "两步方程", "Solve the two-step equation."],
        ["inequality", "不等式", "Graph the inequality on a number line."],
        ["absolute value", "绝对值", "The absolute value of -5 is 5."],
        ["irrational number", "无理数", "Pi is an irrational number."],
        ["rational number", "有理数", "One half is a rational number."],
        ["congruent", "全等的", "Congruent shapes are exactly the same size and shape."],
        ["tessellation", "镶嵌；密铺", "Tiles form a tessellation pattern."],
        ["net", "展开图", "Draw the net of the cube."],
        ["vertex", "顶点", "Each vertex is a corner of the shape."],
        ["edge", "棱；边", "A cube has twelve edges."],
        ["face", "面", "A cube has six faces."],
    ]},
    { id: "grade8-humanities", icon: "🏰", name: "Grade 8 Humanities", zh: "八年级人文", group: "grade8", level: "Grade 8 · Socials/ELA", source: "BC Grade 8 socials + ELA themes", words: [
        ["medieval", "中世纪的", "Knights lived in medieval times."],
        ["feudal", "封建的", "The feudal system had lords and peasants."],
        ["knight", "骑士", "The knight wore shining armour."],
        ["Crusades", "十字军东征", "The Crusades lasted for centuries."],
        ["Renaissance", "文艺复兴", "Art flourished during the Renaissance."],
        ["exploration", "探索；探险", "Exploration mapped new coastlines."],
        ["colonization", "殖民化", "Colonization changed Indigenous lands."],
        ["fur trade", "毛皮贸易", "The fur trade shaped early Canada."],
        ["confederation", "联邦；加拿大建国", "Confederation united several colonies in 1867."],
        ["parliament", "议会", "Parliament makes laws for Canada."],
        ["prime minister", "总理", "The prime minister leads the government."],
        ["election", "选举", "Citizens vote in an election."],
        ["campaign", "竞选活动；战役", "Her campaign promised better transit."],
        ["media", "媒体", "Media shapes how we see events."],
        ["bias", "偏见", "Check articles for bias."],
        ["advertisement", "广告", "The advertisement tries to sell shoes."],
        ["novel", "小说", "We are reading a novel in English class."],
        ["short story", "短篇小说", "A short story is brief but complete."],
        ["essay", "论文；散文", "Write an essay about your hero."],
        ["paragraph", "段落", "Start a new paragraph for each idea."],
        ["thesis", "论点", "Your thesis states your main argument."],
        ["argument", "论证；争论", "Support your argument with evidence."],
        ["counterargument", "反方论点", "Address the counterargument fairly."],
        ["citation", "引用；引文", "Add a citation for each source."],
        ["bibliography", "参考书目", "List your sources in the bibliography."],
        ["protagonist", "主人公", "The protagonist faces many challenges."],
        ["antagonist", "对立角色；对手", "The antagonist opposes the hero."],
        ["suspense", "悬念", "Suspense keeps readers turning pages."],
        ["plague", "瘟疫", "The plague spread across Europe."],
        ["castle", "城堡", "The castle walls were very thick."],
    ]},
    { id: "grade910-science", icon: "🧬", name: "Grade 9-10 Science", zh: "九至十年级科学", group: "grade910", level: "Grade 9-10 · BC Science", source: "BC Grade 9-10 science themes", words: [
        ["element", "元素", "Oxygen is an element."],
        ["compound", "化合物", "Water is a compound of hydrogen and oxygen."],
        ["ion", "离子", "An ion has an electric charge."],
        ["electron", "电子", "An electron has a negative charge."],
        ["proton", "质子", "A proton has a positive charge."],
        ["neutron", "中子", "A neutron has no charge."],
        ["nucleus", "原子核；细胞核", "The nucleus is the centre of the atom."],
        ["periodic table", "元素周期表", "Find iron on the periodic table."],
        ["DNA", "脱氧核糖核酸", "DNA carries genetic instructions."],
        ["gene", "基因", "A gene influences a trait."],
        ["chromosome", "染色体", "Humans have 46 chromosomes."],
        ["heredity", "遗传", "Heredity passes traits to children."],
        ["trait", "性状；特征", "Eye colour is a trait."],
        ["mutation", "突变", "A mutation changes the DNA code."],
        ["velocity", "速度（矢量）", "Velocity includes direction."],
        ["acceleration", "加速度", "Acceleration is a change in velocity."],
        ["momentum", "动量", "A heavy truck has great momentum."],
        ["voltage", "电压", "Voltage pushes electrons through a circuit."],
        ["resistance", "电阻；阻力", "Resistance slows electric current."],
        ["cellular respiration", "细胞呼吸", "Cellular respiration releases energy from glucose."],
        ["mitosis", "有丝分裂", "Mitosis makes two identical cells."],
        ["meiosis", "减数分裂", "Meiosis makes sex cells."],
        ["protein", "蛋白质", "Enzymes are a type of protein."],
        ["enzyme", "酶", "An enzyme speeds up digestion."],
        ["chemical reaction", "化学反应", "Rust forms in a chemical reaction."],
        ["reactant", "反应物", "Oxygen is a reactant in burning."],
        ["product", "产物；产品", "Carbon dioxide is a product of burning."],
        ["equilibrium", "平衡", "The system reached equilibrium."],
        ["electric current", "电流", "Electric current flows through the wire."],
        ["genetic", "遗传的", "Genetic traits run in families."],
    ]},
    { id: "grade910-math", icon: "🧮", name: "Grade 9-10 Math", zh: "九至十年级数学", group: "grade910", level: "Grade 9-10 · BC Math", source: "BC Grade 9-10 math themes", words: [
        ["algebra", "代数", "Algebra uses letters for unknown numbers."],
        ["polynomial", "多项式", "A polynomial has one or more terms."],
        ["monomial", "单项式", "3x is a monomial."],
        ["binomial", "二项式", "x + 2 is a binomial."],
        ["expand", "展开", "Expand the brackets carefully."],
        ["simplify", "化简", "Simplify the expression."],
        ["linear function", "线性函数", "A linear function graphs as a straight line."],
        ["quadratic", "二次的", "A quadratic equation has x squared."],
        ["parabola", "抛物线", "The graph of y = x² is a parabola."],
        ["system of equations", "方程组", "Solve the system of equations."],
        ["radical", "根式", "A radical uses a root symbol."],
        ["trigonometry", "三角学", "Trigonometry studies triangle ratios."],
        ["sine", "正弦", "In a right triangle, sine is opposite over hypotenuse."],
        ["cosine", "余弦", "In a right triangle, cosine is adjacent over hypotenuse."],
        ["tangent", "正切；切线", "In a right triangle, tangent is opposite over adjacent."],
        ["dilation", "位似放大/缩小", "A dilation changes the size of a shape."],
        ["translation", "平移", "A translation slides a shape."],
        ["statistics", "统计学", "Statistics helps us understand data."],
        ["standard deviation", "标准差", "Standard deviation measures spread."],
        ["factoring", "因式分解", "Factoring reverses expanding."],
        ["domain", "定义域", "The domain is all possible x values."],
        ["range of a function", "函数值域", "The range of a function is all its y-values."],
        ["slope-intercept form", "斜截式", "Write it in slope-intercept form."],
        ["exponent law", "幂的运算性质", "Use an exponent law to simplify."],
        ["prime factorization", "质因数分解", "Find the prime factorization of 60."],
        ["greatest common factor", "最大公因数", "The greatest common factor of 12 and 18 is 6."],
        ["least common multiple", "最小公倍数", "The least common multiple of 4 and 6 is 12."],
        ["unit circle", "单位圆", "The unit circle has radius one."],
        ["similar triangles", "相似三角形", "Similar triangles have equal corresponding angles."],
        ["midpoint", "中点", "Find the midpoint of the segment."],
    ]},
    { id: "grade910-humanities", icon: "📰", name: "Grade 9-10 Humanities", zh: "九至十年级人文", group: "grade910", level: "Grade 9-10 · Socials/ELA", source: "BC Grade 9-10 socials + ELA themes", words: [
        ["Industrial Revolution", "工业革命", "The Industrial Revolution led to many new factories."],
        ["urbanization", "城市化", "Urbanization makes cities grow quickly."],
        ["immigration", "移民（入境）", "Immigration brings new cultures to Canada."],
        ["emigration", "移民（出境）", "Emigration means leaving your country to live elsewhere."],
        ["nationalism", "民族主义", "Nationalism is pride in your nation."],
        ["imperialism", "帝国主义", "Imperialism expands empires by force."],
        ["colonialism", "殖民主义", "Colonialism harmed Indigenous peoples."],
        ["propaganda", "宣传", "Propaganda tries to control opinions."],
        ["Great Depression", "大萧条", "The Great Depression caused mass unemployment."],
        ["charter", "宪章", "The Charter protects rights and freedoms."],
        ["federal", "联邦的", "The federal government runs national programs."],
        ["provincial", "省的", "Provincial governments run schools."],
        ["municipal", "市政的", "Municipal governments fix local roads."],
        ["reconciliation", "和解", "Reconciliation builds respectful relationships."],
        ["residential school", "原住民寄宿学校", "Residential schools harmed Indigenous families."],
        ["tragedy", "悲剧", "Macbeth is a tragedy."],
        ["comedy", "喜剧", "A comedy is meant to be funny."],
        ["irony", "反讽", "The irony is that the fire station burned down."],
        ["satire", "讽刺作品", "Satire mocks foolish behaviour."],
        ["allegory", "讽喻；寓意作品", "Animal Farm is an allegory."],
        ["symbolism", "象征手法", "Symbolism gives objects deeper meaning."],
        ["motif", "母题；反复出现的元素", "Light is a motif in the novel."],
        ["tone", "语气；基调", "The author's tone is serious."],
        ["mood", "氛围；心情", "The mood of the scene is eerie."],
        ["diction", "措辞", "Formal diction suits an essay."],
        ["syntax", "句法", "Syntax is how sentences are built."],
        ["rhetoric", "修辞学", "Rhetoric is the art of persuasion."],
        ["world war", "世界大战", "The world war involved many nations."],
        ["armistice", "停战协定", "The armistice ended the fighting."],
        ["suffrage", "选举权", "Women fought for suffrage."],
    ]},
    { id: "awl3", icon: "📘", name: "Academic AWL 3", zh: "学术词表第3组", group: "academic", level: "AWL sublist 3", source: "Coxhead Academic Word List, sublist 3", words: [
        ["alternative", "替代的；选择", "Is there an alternative plan?"],
        ["circumstance", "情况；环境", "Under the circumstances, we stayed home."],
        ["comment", "评论", "Add a comment below the post."],
        ["component", "组成部分", "Each component of the machine matters."],
        ["consent", "同意；许可", "You need parental consent for the trip."],
        ["considerable", "相当大的", "There was considerable damage."],
        ["constant", "恒定的；持续的", "The temperature stayed constant."],
        ["contribute", "贡献；促成", "Everyone can contribute an idea."],
        ["maximize", "最大化", "Maximize your practice time."],
        ["core", "核心", "The core idea is simple."],
        ["criteria", "标准（复数）", "Meet all the criteria for the award."],
        ["deduce", "推断出", "Deduce the answer from the clues."],
        ["demonstrate", "演示；证明", "Demonstrate how the device works."],
        ["document", "文件；记录", "Save the document before closing."],
        ["dominate", "主导；支配", "One team dominated the game."],
        ["emphasis", "强调；重点", "Put emphasis on the key word."],
        ["ensure", "确保", "Ensure the door is locked."],
        ["exclude", "排除", "Exclude outliers from the data."],
        ["framework", "框架", "Use a framework to organize your essay."],
        ["illustrate", "说明；阐明", "Illustrate your point with an example."],
        ["imply", "暗示", "His smile seemed to imply agreement."],
        ["initial", "最初的", "My initial idea changed later."],
        ["instance", "例子；实例", "For instance, consider this case."],
        ["interact", "互动", "Students interact in group work."],
        ["justify", "证明合理", "Justify your answer with evidence."],
        ["layer", "层", "A layer of snow covered the ground."],
        ["locate", "定位；找到", "Locate the city on the map."],
        ["outcome", "结果", "The outcome surprised everyone."],
        ["sufficient", "足够的", "We have sufficient time."],
        ["technique", "技巧；技术", "Practice this technique daily."],
    ]},
    { id: "awl4", icon: "📙", name: "Academic AWL 4", zh: "学术词表第4组", group: "academic", level: "AWL sublist 4", source: "Coxhead Academic Word List, sublist 4", words: [
        ["access", "访问；通道", "Students have access to the library."],
        ["adequate", "足够的；适当的", "We have adequate supplies."],
        ["annual", "每年的", "The annual fair is in August."],
        ["apparent", "明显的", "It became apparent that he was lost."],
        ["approximate", "近似的；大约", "The approximate cost is fifty dollars."],
        ["attitude", "态度", "A positive attitude helps learning."],
        ["attribute", "归因于；属性", "Attribute the success to teamwork."],
        ["civil", "公民的；民用的", "Civil rights protect all citizens."],
        ["code", "代码；准则", "Write code to control the robot."],
        ["commit", "致力于；犯（错）", "Commit to practising every day."],
        ["communicate", "沟通", "Communicate clearly with your team."],
        ["concentrate", "集中注意力", "Concentrate on the question."],
        ["contrast", "对比；对照", "Contrast the two characters."],
        ["debate", "辩论", "We had a debate about school uniforms."],
        ["dimension", "维度；尺寸", "Measure each dimension of the box."],
        ["domestic", "国内的；家庭的", "Domestic flights stay within Canada."],
        ["emerge", "出现；浮现", "A pattern began to emerge."],
        ["error", "错误", "Find the error in the calculation."],
        ["goal", "目标", "Set a goal for this week."],
        ["grant", "授予；拨款", "The grant funded new computers."],
        ["implement", "实施", "Implement the plan step by step."],
        ["impose", "强加；征收", "Do not impose your opinion on others."],
        ["integrate", "整合", "Integrate new words into your writing."],
        ["internal", "内部的", "Internal organs are inside the body."],
        ["investigate", "调查", "Investigate why the plant died."],
        ["label", "标签", "Label each part of the diagram."],
        ["mechanism", "机制；机械装置", "The mechanism opens the gate."],
        ["obvious", "明显的", "The answer was obvious."],
        ["option", "选项", "Choose the best option."],
        ["predict", "预测", "Predict what happens next."],
    ]},
    { id: "awl5", icon: "📕", name: "Academic AWL 5", zh: "学术词表第5组", group: "academic", level: "AWL sublist 5", source: "Coxhead Academic Word List, sublist 5", words: [
        ["academy", "学院", "She studies at a music academy."],
        ["adjust", "调整", "Adjust the volume, please."],
        ["alter", "改变", "Alter the design slightly."],
        ["aware", "意识到的", "Be aware of your surroundings."],
        ["capacity", "容量；能力", "The hall has a capacity of 500."],
        ["clause", "条款；从句", "Read each clause of the contract."],
        ["notion", "概念；想法", "The notion of fairness matters in school."],
        ["consult", "咨询；查阅", "Consult a dictionary for the meaning."],
        ["contact", "联系；接触", "Contact the school office."],
        ["decline", "下降；拒绝", "Prices began to decline."],
        ["draft", "草稿", "Write a first draft."],
        ["enable", "使能够", "Practice enables you to improve."],
        ["enforce", "执行；强制", "Police enforce traffic laws."],
        ["equivalent", "等价的", "One metre is equivalent to 100 centimetres."],
        ["evolution", "进化；演变", "Evolution explains how species change."],
        ["sustain", "维持；支撑", "Food sustains your body."],
        ["expose", "暴露；揭露", "Expose the plant to sunlight."],
        ["external", "外部的", "External forces pushed the object."],
        ["facilitate", "促进；使便利", "Good tools facilitate learning."],
        ["fundamental", "基本的；根本的", "Reading is a fundamental skill."],
        ["generate", "产生；生成", "A wind turbine can generate electricity."],
        ["generation", "一代人；产生", "Our generation uses smartphones."],
        ["logic", "逻辑", "Use logic to solve the puzzle."],
        ["margin", "页边；余地", "Write notes in the margin."],
        ["medical", "医学的", "Seek medical help if you are ill."],
        ["mental", "心理的；精神的", "Mental health matters."],
        ["modify", "修改", "Modify the plan as needed."],
        ["monitor", "监测；显示器", "Monitor the temperature closely."],
        ["network", "网络", "The school network is fast."],
        ["objective", "目标；客观的", "The objective is to finish by Friday."],
    ]},
];


// ---- Wife library: daily communication -> finance/academic/IELTS ----
// 16 words/pack = 2 days at 8/day. Headwords from public topic areas;
// definitions/examples original. AWL = Coxhead Academic Word List.
export const WIFE_PACKS = [
 {id:"wife-smalltalk",icon:"💬",name:"Greetings & Small Talk",zh:"问候与闲聊",group:"wife",level:"Beginner · Daily",source:"Daily communication",words:[
  ["How's it going?","最近怎么样？","Hi, how's it going today?"],["long time no see","好久不见","Long time no see! How is your family?"],["by the way","顺便说一下","By the way, the meeting moved to Friday."],["sounds good","听起来不错","Lunch at noon sounds good."],["take care","保重","Take care and see you soon."],["good luck","祝好运","Good luck with your interview!"],["congratulations","恭喜","Congratulations on your new job!"],["I'm sorry to hear that","听到这个很难过","I'm sorry to hear that; I hope he feels better."],["never mind","没关系；算了","Never mind, we can try again tomorrow."],["of course","当然","Of course, I can help you."],["maybe later","也许晚点","Maybe later; I am busy now."],["see you around","回头见","See you around! Take care."],["have a nice day","祝你一天愉快","Have a nice day at school!"],["what do you mean?","你是什么意思？","Sorry, what do you mean by that?"],["could you repeat that?","你能重复一下吗？","Could you repeat that slowly, please?"],["I see","我明白了","I see, thank you for explaining."]]},
 {id:"wife-phone",icon:"📞",name:"Phone & Appointments",zh:"电话与预约",group:"wife",level:"Beginner · Daily",source:"Daily communication",words:[
  ["appointment","预约","I have a dentist appointment at two."],["available","有空的；可用的","Is the doctor available tomorrow?"],["reschedule","改期","Can we reschedule to next week?"],["cancel","取消","I need to cancel my appointment."],["confirm","确认","Please confirm your booking by email."],["voicemail","语音信箱","Please leave a voicemail after the tone."],["call back","回电话","I will call back in ten minutes."],["hold on","稍等","Hold on, let me check the calendar."],["wrong number","打错电话","Sorry, you have the wrong number."],["text message","短信","Send me a text message when you arrive."],["reminder","提醒","I got a reminder about the meeting."],["waiting list","候补名单","You are on the waiting list for the class."],["check in","登记；签到","Please check in at the front desk."],["fill out","填写","Fill out this form, please."],["signature","签名","We need your signature here."],["deadline","截止日期","The deadline is Friday at noon."]]},
 {id:"wife-housing",icon:"🏠",name:"Housing & Home Life",zh:"住房与家居",group:"wife",level:"Beginner · Daily",source:"Daily communication",words:[
  ["landlord","房东","Our landlord fixed the heater."],["rent","租金","Rent is due on the first of the month."],["lease","租约","We signed a one-year lease."],["neighbour","邻居","Our neighbour is very friendly."],["laundry","洗衣","I do laundry on Sundays."],["garbage","垃圾","Garbage day is Tuesday."],["recycling","回收","Put bottles in the recycling bin."],["heater","取暖器；加热器","The heater keeps the room warm."],["leak","漏水","There is a leak under the sink."],["repair","修理","We need to repair the window."],["furniture","家具","The apartment has simple furniture."],["quiet","安静的","Please be quiet after ten at night."],["parking spot","停车位","Our parking spot is near the door."],["mailbox","信箱","Check the mailbox for letters."],["key","钥匙","I left my key at home."],["move in","搬入","We move in next month."]]},
 {id:"wife-parenting",icon:"🧸",name:"Parenting & School Life",zh:"育儿与学校生活",group:"wife",level:"Beginner · Daily",source:"Daily communication",words:[
  ["pick up","接（孩子）","I pick up my son at three."],["drop off","送（孩子）","I drop off my daughter at eight."],["playdate","小朋友一起玩的约会","They have a playdate on Saturday."],["babysitter","临时保姆","The babysitter comes at six."],["snack","零食","Pack a healthy snack for school."],["lunchbox","午餐盒","His lunchbox is in his backpack."],["permission slip","许可单","Sign the permission slip for the trip."],["parent-teacher meeting","家长会","The parent-teacher meeting is Thursday."],["progress","进步","She is making good progress in reading."],["behaviour","行为","The teacher praised his behaviour."],["encourage","鼓励","Encourage children to read every day."],["routine","日常作息；惯例","A bedtime routine helps children sleep."],["screen time","屏幕时间","We limit screen time to one hour."],["friendship","友谊","Friendship takes time and kindness."],["birthday party","生日派对","She was invited to a birthday party."],["grow up","长大","Children grow up so fast."]]},
 {id:"wife-finance",icon:"🏦",name:"Finance & Banking",zh:"金融与银行",group:"wife",level:"Intermediate · Finance",source:"Canadian daily finance",words:[
  ["account","账户","I opened a savings account."],["budget","预算","Our family budget is tight this month."],["mortgage","房贷","They pay their mortgage every month."],["interest","利息","The bank pays interest on savings."],["tax","税","Income tax is due in April."],["insurance","保险","Car insurance is expensive in BC."],["salary","工资","Her salary is paid every two weeks."],["expense","开支","Groceries are our biggest expense."],["save up","攒钱","We save up for a family trip."],["borrow","借入","Can I borrow twenty dollars?"],["lend","借出","The bank will lend us money for a house."],["debt","债务","Try to pay off credit card debt."],["credit card","信用卡","I pay by credit card at the store."],["bill","账单","The electricity bill came today."],["receipt","收据","Keep the receipt for your records."],["invest","投资","Many people invest for retirement."]]},
 {id:"wife-academic",icon:"🎓",name:"Academic Starter AWL 1",zh:"学术入门",group:"wife",level:"Intermediate · AWL 1",source:"Coxhead Academic Word List sublist 1",words:[
  ["analyse","分析","Analyse the results carefully."],["approach","方法；接近","A new approach may work better."],["available","可获得的","This book is available online."],["benefit","好处","Exercise has many benefits."],["concept","概念","The concept is hard to explain."],["context","背景；语境","Read the word in context."],["create","创造","Create a plan before you start."],["data","数据","The data shows a clear trend."],["define","定义","Define the word in your own words."],["environment","环境","Protect the environment for children."],["evidence","证据","There is evidence that sleep helps learning."],["factor","因素","Price is an important factor."],["identify","识别","Identify the main idea of the paragraph."],["method","方法","This method is simple and effective."],["process","过程","Learning is a slow process."],["significant","重要的；显著的","There was a significant change in prices."]]},
 {id:"wife-ielts-foundation",icon:"📝",name:"IELTS Foundation Topics",zh:"雅思基础话题",group:"wife",level:"IELTS · Band 5-6",source:"IELTS public topic areas",words:[
  ["environment","环境","The environment needs our protection."],["pollution","污染","Air pollution is a problem in big cities."],["education","教育","Education opens many doors."],["technology","科技","Technology changes how we learn."],["health","健康","Good health is more important than money."],["government","政府","The government built a new library."],["society","社会","In modern society, people live longer."],["advantage","优点","Online learning has many advantages."],["disadvantage","缺点","A disadvantage is less face-to-face time."],["increase","增加","Prices increase every year."],["decrease","减少","Traffic decreased during the holiday."],["solution","解决方案","We need a solution to this problem."],["opinion","观点","In my opinion, reading is essential."],["however","然而","It is expensive; however, it is useful."],["therefore","因此","He studied hard; therefore, he passed."],["for example","例如","For example, cycling is healthy and cheap."]]},
 {id:"wife-ielts-speaking",icon:"🗣️",name:"IELTS Speaking Phrases",zh:"雅思口语短语",group:"wife",level:"IELTS · Speaking",source:"IELTS Speaking public topics",words:[
  ["in my opinion","在我看来","In my opinion, family time is precious."],["to be honest","老实说","To be honest, I prefer quiet places."],["as far as I know","据我所知","As far as I know, the shop closes at nine."],["it depends on","取决于","It depends on the weather."],["on the other hand","另一方面","On the other hand, city life is convenient."],["in general","总的来说","In general, Canadians are friendly."],["at the moment","目前","At the moment, I am learning English."],["in the future","将来","In the future, I hope to travel more."],["because of this","因为这个","Because of this, we moved to Victoria."],["for instance","比如","For instance, my son loves reading."],["I would say","我会说","I would say it is quite difficult."],["not really","不太；其实不","Not really, I don't watch much TV."],["a lot of","很多","A lot of people enjoy the coast."],["kind of","有点；一种","It is kind of cold today."],["used to","过去常常","I used to live in a small town."],["look forward to","期待","I look forward to the weekend."]]},
 {id:"wife-work",icon:"💼",name:"Work & Office",zh:"工作与办公室",group:"wife",level:"Intermediate · Work",source:"Daily communication",words:[
  ["meeting","会议","The meeting starts at ten."],["colleague","同事","My colleague helped me today."],["manager","经理","The manager approved the plan."],["schedule","日程","Check the schedule for tomorrow."],["overtime","加班","She worked overtime last night."],["experience","经验","He has five years of experience."],["skill","技能","Communication is an important skill."],["training","培训","New staff need training."],["apply for","申请","I will apply for this job."],["interview","面试","The interview went well."],["resume","简历","Send your resume by email."],["full-time","全职的","She works full-time at a clinic."],["part-time","兼职的","He has a part-time job on weekends."],["vacation","年假；假期","We get two weeks of vacation."],["sick leave","病假","I took sick leave yesterday."],["teamwork","团队合作","Teamwork makes the job easier."]]},
 {id:"wife-travel",icon:"✈️",name:"Travel & Transport",zh:"旅行与交通",group:"wife",level:"Beginner · Travel",source:"Daily communication",words:[
  ["ticket","票","Buy a ticket at the counter."],["passport","护照","Keep your passport safe."],["luggage","行李","Our luggage is very heavy."],["flight","航班","The flight lands at noon."],["delay","延误","There is a delay because of snow."],["gate","登机口","Boarding is at gate twelve."],["seat","座位","My seat is by the window."],["hotel","酒店","The hotel is near the harbour."],["map","地图","Use a map to find the museum."],["directions","路线指引","Can you give me directions?"],["ferry","渡轮","The ferry goes to Vancouver."],["bus stop","公交站","Wait at the bus stop."],["traffic","交通","Traffic is heavy this morning."],["parking","停车","Parking is free on Sundays."],["journey","旅程","Have a safe journey home."],["souvenir","纪念品","She bought a souvenir for her friend."]]},
 {id:"wife-health",icon:"🌿",name:"Health & Wellness",zh:"健康与保健",group:"wife",level:"Beginner · Health",source:"Daily communication",words:[
  ["appointment","预约","Make an appointment with the doctor."],["symptom","症状","Fever is a symptom of the flu."],["medicine","药","Take this medicine after meals."],["headache","头痛","I have a headache today."],["tired","累的","She feels tired after work."],["exercise","锻炼","Exercise every day to stay healthy."],["balanced diet","均衡饮食","A balanced diet includes vegetables."],["sleep well","睡得好","Children need to sleep well."],["stress","压力","Walking reduces stress."],["dentist","牙医","See the dentist twice a year."],["pharmacy","药房","The pharmacy is next to the clinic."],["vitamin","维生素","Oranges have vitamin C."],["allergy","过敏","He has a pollen allergy."],["recover","康复","Rest and you will recover soon."],["check-up","体检","I have a check-up next month."],["healthy habit","健康习惯","Drinking water is a healthy habit."]]},
 {id:"wife-victoria",icon:"🌸",name:"News & Community Victoria",zh:"维多利亚社区",group:"wife",level:"Intermediate · Community",source:"Victoria BC community life",words:[
  ["community","社区","Our community is welcoming."],["library","图书馆","The library has story time for kids."],["market","市场","The farmers' market is on Saturday."],["harbour","海港","Boats sail in the harbour."],["beach","海滩","We walk on the beach at sunset."],["trail","小径","The trail goes through the forest."],["festival","节日活动","The summer festival is colourful."],["volunteer","志愿者","She is a volunteer at school."],["neighbourhood","社区；街区","Our neighbourhood is quiet and green."],["weather forecast","天气预报","The weather forecast says rain tomorrow."],["bus route","公交线路","This bus route goes downtown."],["recycle","回收利用","Recycle glass and paper separately."],["garden","花园","Tomatoes grow well in our garden."],["local","本地的","Buy local food when you can."],["event","活动","There is a free event at the park."],["safety","安全","Safety first when cycling."]]},
];

// ---- Primary school library: son's friend (6/day starter) ----
// 18 packs x 12 words = 2 days/pack at 6/day. Fun topics, simple
// examples, Chinese definitions. Same queue/dedupe/pick-words flow.
export const PRIMARY_PACKS = [
 {"id":"primary-animals","icon":"🐶","name":"Animals","zh":"动物","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["dog","狗","The dog runs in the park."],["cat","猫","The cat sleeps on the mat."],["bird","鸟","A bird sings in the tree."],["fish","鱼","The fish swims in the pond."],["rabbit","兔子","The rabbit eats a carrot."],["bear","熊","The bear is big and brown."],["duck","鸭子","The duck swims on the lake."],["pig","猪","The pig is pink."],["cow","奶牛","The cow eats grass."],["frog","青蛙","The frog can jump high."],["butterfly","蝴蝶","A butterfly flies over the flowers."],["elephant","大象","The elephant has a long nose."]]},
 {"id":"primary-colours","icon":"🌈","name":"Colours & Shapes","zh":"颜色与形状","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["red","红色的","I have a red apple."],["blue","蓝色的","The sky is blue."],["yellow","黄色的","The sun is yellow."],["green","绿色的","The grass is green."],["pink","粉红色的","She wears a pink dress."],["purple","紫色的","Grapes can be purple."],["orange","橙色的","The pumpkin is orange."],["circle","圆形","Draw a circle on the paper."],["square","正方形","This shape is a square."],["triangle","三角形","A triangle has three sides."],["star","星星；星形","I see a star in the sky."],["heart","爱心；心脏","Draw a heart for Mom."]]},
 {"id":"primary-food","icon":"🍎","name":"Yummy Food","zh":"好吃的食物","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["apple","苹果","I eat an apple every day."],["banana","香蕉","The banana is sweet."],["bread","面包","We eat bread for breakfast."],["milk","牛奶","Drink your milk, please."],["egg","鸡蛋","The egg is in the pan."],["rice","米饭","Rice is hot and soft."],["cake","蛋糕","The cake is for your birthday."],["cheese","奶酪","The mouse likes cheese."],["carrot","胡萝卜","A carrot is orange."],["strawberry","草莓","The strawberry is red and sweet."],["ice cream","冰淇淋","Ice cream is cold and yummy."],["water","水","I drink water when I am thirsty."]]},
 {"id":"primary-family","icon":"👨‍👩‍👧","name":"My Family","zh":"我的家人","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["mother","妈妈","My mother reads to me."],["father","爸爸","My father cooks dinner."],["sister","姐妹","My sister plays with me."],["brother","兄弟","My brother rides a bike."],["baby","宝宝","The baby is sleeping."],["grandma","奶奶；外婆","Grandma makes soup."],["grandpa","爷爷；外公","Grandpa tells a story."],["friend","朋友","My friend sits with me."],["family","家庭；家人","I love my family."],["home","家","We go home after school."],["love","爱；喜欢","I love my family."],["hug","拥抱","Give Mom a hug."]]},
 {"id":"primary-body","icon":"🧒","name":"My Body","zh":"我的身体","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["head","头","Put the hat on your head."],["eye","眼睛","I see with my eyes."],["ear","耳朵","I hear with my ears."],["nose","鼻子","My nose can smell flowers."],["mouth","嘴巴","Open your mouth, please."],["hand","手","Wash your hands before lunch."],["foot","脚","My foot is in my shoe."],["hair","头发","Her hair is long."],["tooth","牙齿","Brush your teeth at night."],["arm","手臂","Raise your arm to answer."],["leg","腿","My legs help me run."],["smile","微笑","Smile for the photo!"]]},
 {"id":"primary-school","icon":"✏️","name":"School Fun","zh":"快乐学校","group":"primary","level":"Primary · Grade 1-2","source":"Primary school fun topics","words":[["book","书","I read a book at school."],["pencil","铅笔","Write with a pencil."],["desk","课桌","My book is on the desk."],["chair","椅子","Sit on the chair, please."],["classroom","教室","Our classroom is bright."],["playground","操场","We play on the playground."],["story","故事","Tell me a story, please."],["song","歌曲","We sing a song together."],["draw","画画","I draw a cat."],["read","阅读","Read the words slowly."],["write","写","Write your name here."],["listen","听","Listen to the teacher."]]},
 {"id":"primary-nature","icon":"🌳","name":"Nature Walk","zh":"大自然","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["tree","树","The tree gives us shade."],["flower","花","The flower smells sweet."],["leaf","叶子","A leaf falls from the tree."],["river","河流","The river flows to the sea."],["mountain","山","Snow covers the mountain."],["forest","森林","Animals live in the forest."],["seed","种子","Plant the seed in the soil."],["garden","花园","We grow tomatoes in the garden."],["rock","岩石；石头","The rock is hard and grey."],["cloud","云","A cloud moves across the sky."],["rainbow","彩虹","A rainbow comes after rain."],["beach","海滩","We build castles on the beach."]]},
 {"id":"primary-weather","icon":"☀️","name":"Weather Days","zh":"天气","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["sunny","晴朗的","It is sunny today."],["rainy","下雨的","Take an umbrella on rainy days."],["snowy","下雪的","We make a snowman on snowy days."],["windy","有风的","It is windy by the sea."],["cloudy","多云的","The sky is cloudy this morning."],["hot","热的","The soup is hot."],["cold","冷的","Winter in Canada is cold."],["warm","温暖的","The blanket keeps me warm."],["storm","暴风雨","The storm knocked down a tree."],["thunder","雷声","Thunder is loud."],["season","季节","Spring is my favourite season."],["umbrella","雨伞","Open your umbrella in the rain."]]},
 {"id":"primary-home","icon":"🏡","name":"Around Home","zh":"家里周围","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["kitchen","厨房","Mom cooks in the kitchen."],["bedroom","卧室","My bed is in the bedroom."],["bathroom","浴室","Brush your teeth in the bathroom."],["window","窗户","Open the window for fresh air."],["door","门","Please close the door."],["table","桌子","Put the cups on the table."],["bed","床","I sleep in my bed."],["lamp","台灯","Turn on the lamp to read."],["stairs","楼梯","Walk carefully on the stairs."],["sofa","沙发","We sit on the sofa to read."],["clock","时钟","The clock says three o'clock."],["toy","玩具","Put your toys away, please."]]},
 {"id":"primary-sports","icon":"⚽","name":"Sports & Play","zh":"运动与游戏","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["run","跑","Run to the finish line."],["jump","跳","Jump over the rope."],["swim","游泳","Fish swim in water."],["kick","踢","Kick the ball to me."],["throw","扔；投","Throw the ball gently."],["catch","接住","Catch the ball with both hands."],["bike","自行车","Ride your bike safely."],["skate","滑冰；滑板","We skate at the rink."],["team","团队","Our team works together."],["win","赢","We can win if we try our best."],["game","游戏；比赛","Let's play a game."],["dance","跳舞","Dance to the music."]]},
 {"id":"primary-music","icon":"🎵","name":"Music & Art","zh":"音乐与美术","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["music","音乐","Music makes me happy."],["piano","钢琴","She plays the piano well."],["guitar","吉他","He plays songs on the guitar."],["drum","鼓","Beat the drum softly."],["sing","唱歌","Sing with your friends."],["paint","绘画；颜料","Paint a picture of the sea."],["colour","颜色","What colour is your bag?"],["picture","图画；照片","Draw a picture of your family."],["dancer","舞者","The dancer moves gracefully."],["artist","艺术家","The artist paints flowers."],["loud","大声的","The drum is loud."],["quiet","安静的","Be quiet in the library."]]},
 {"id":"primary-feelings","icon":"💛","name":"Feelings","zh":"感受","group":"primary","level":"Primary · Grade 3-4","source":"Primary school fun topics","words":[["happy","开心的","I feel happy today."],["sad","难过的","He feels sad when it rains."],["angry","生气的","Take a breath when you feel angry."],["scared","害怕的","The loud noise made me scared."],["excited","兴奋的","I am excited about the trip."],["tired","累的","I feel tired after running."],["proud","自豪的","I am proud of my work."],["kind","友善的","Be kind to your friends."],["brave","勇敢的","Be brave and try again."],["shy","害羞的","She feels shy at first."],["surprised","惊讶的","I was surprised by the gift."],["calm","平静的","Breathe slowly and feel calm."]]},
 {"id":"primary-science","icon":"🔬","name":"Young Scientist","zh":"小小科学家","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["experiment","实验","We did an experiment with water."],["observe","观察","Observe the plant every day."],["measure","测量","Measure the rope with a ruler."],["energy","能量","The sun gives us energy."],["gravity","重力","Gravity pulls things down."],["magnet","磁铁","A magnet attracts some kinds of metal."],["liquid","液体","Water is a liquid."],["solid","固体","Ice is a solid."],["habitat","栖息地","The pond is a habitat for frogs."],["recycle","回收利用","Recycle paper and glass."],["planet","行星","Earth is our planet."],["discover","发现","Scientists discover new things."]]},
 {"id":"primary-geography","icon":"🗺️","name":"Maps & Places","zh":"地图与地方","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["map","地图","Use a map to find the park."],["country","国家","Canada is a big country."],["city","城市","Victoria is a city by the sea."],["ocean","海洋","The ocean is deep and blue."],["island","岛屿","We took a ferry to the island."],["desert","沙漠","A desert is dry and sandy."],["valley","山谷","A river runs through the valley."],["capital","首都","Ottawa is the capital of Canada."],["north","北方","The compass points north."],["south","南方","Birds fly south in winter."],["bridge","桥","Cross the bridge carefully."],["village","村庄","The village is quiet and small."]]},
 {"id":"primary-history","icon":"🏺","name":"History Heroes","zh":"历史故事","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["ancient","古代的","Ancient people built stone houses."],["king","国王","The king lived in a castle."],["queen","女王","The queen wore a crown."],["castle","城堡","The castle has tall towers."],["treasure","宝藏","Pirates hid treasure on the island."],["journey","旅程","The journey took many days."],["invent","发明","People invent tools to help us."],["storyteller","讲故事的人","The storyteller told an old tale."],["museum","博物馆","We saw dinosaurs at the museum."],["past","过去","In the past, people rode horses."],["future","未来","In the future, cars may fly."],["hero","英雄","A hero helps other people."]]},
 {"id":"primary-tech","icon":"🤖","name":"Tech Kids","zh":"科技小达人","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["computer","电脑","I type on the computer."],["robot","机器人","The robot can dance."],["code","代码；编程","We code a game in class."],["screen","屏幕","Look away from the screen sometimes."],["keyboard","键盘","Type your name on the keyboard."],["camera","相机","Take a photo with the camera."],["video","视频","Watch the video with a grown-up."],["password","密码","Keep your password secret."],["internet","互联网","Ask before using the internet."],["build","建造；搭建","Build a tower with blocks."],["machine","机器","A machine helps us work."],["inventor","发明家","The inventor made a new toy."]]},
 {"id":"primary-adventure","icon":"🧭","name":"Adventure Time","zh":"冒险时间","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["explore","探索","Explore the forest trail."],["climb","攀爬","Climb the hill slowly."],["camp","露营","We camp under the stars."],["tent","帐篷","Sleep in a tent at night."],["compass","指南针","A compass shows direction."],["trail","小径","Follow the trail through the trees."],["cave","洞穴","Bats sleep in the cave."],["waterfall","瀑布","The waterfall is loud and beautiful."],["sail","航行；帆","Sail across the bay."],["treasure map","藏宝图","Follow the treasure map."],["adventure","冒险","Reading is an adventure."],["discovery","发现","The fossil was an exciting discovery."]]},
 {"id":"primary-academic","icon":"📚","name":"School Words","zh":"学校词汇","group":"primary","level":"Primary · Grade 5-6","source":"Primary school fun topics","words":[["question","问题","Ask a question if you are unsure."],["answer","答案；回答","Write your answer in the box."],["example","例子","Give an example of a fruit."],["compare","比较","Compare the two pictures."],["describe","描述","Describe your favourite animal."],["explain","解释","Explain how you solved it."],["practise","练习（动词）","Practise reading every day."],["remember","记住","Remember to bring your lunch."],["improve","提高；改进","Practice helps you improve."],["challenge","挑战","A challenge helps us grow."],["project","项目；课题","Our science project is about plants."],["present","展示；呈现","Present your project to the class."]]},
];

export const ALL_PACKS = [...PRIMARY_PACKS, ...TOPIC_PACKS, ...WIFE_PACKS, ...GRADE7_PACKS, ...PATHWAY_PACKS];

/**
 * Canadian (BC) education categories. Pack ids never change, so
 * progress/category stored per word is preserved; only the library
 * grouping and level badge are recategorized:
 *   Elementary School    Kindergarten-Grade 5
 *   Middle School        Grade 6-8
 *   Secondary School     Grade 9-12
 *   College & University academic / IELTS / finance
 *   Daily Life & Adult   everyday communication
 * Grade 5-6 transition packs sit in Middle School (Grade 6 entry),
 * AWL sublists 3-5 in Secondary (pre-university), and the wife
 * library's finance/academic/IELTS packs in College & University.
 */
export const PACK_GROUPS = [
    { id: "community", name: "Community Lists", icon: "👥", sub: "Shared by learners & parents" },
    { id: "elementary", name: "Elementary School", icon: "🧸", sub: "Kindergarten–Grade 5" },
    { id: "middle", name: "Middle School", icon: "🎒", sub: "Grade 6–8" },
    { id: "secondary", name: "Secondary School", icon: "🗺️", sub: "Grade 9–12" },
    { id: "college", name: "College & University", icon: "🎓", sub: "Academic · IELTS · Finance" },
    { id: "adult", name: "Daily Life & Adult", icon: "💬", sub: "Everyday communication" },
];

const COLLEGE_PACK_IDS = new Set(["wife-finance", "wife-academic", "wife-ielts-foundation", "wife-ielts-speaking"]);

function recategorizePack(pack) {
    const gradeBand = (pack.level || "").match(/Grade ([0-9]+(?:-[0-9]+)?)/)?.[1] || "";
    if (pack.group === "primary") {
        const top = Number(gradeBand.split("-").pop() || 0);
        pack.group = top >= 6 ? "middle" : "elementary";
        pack.level = `${pack.group === "middle" ? "Middle School" : "Elementary"} · Grade ${gradeBand}`;
        pack.source = pack.group === "middle" ? "Middle school fun topics" : "Elementary school fun topics";
    } else if (pack.group === "grade7" || pack.group === "grade8") {
        pack.group = "middle";
        pack.level = `Middle School · ${pack.level}`;
    } else if (pack.group === "grade910") {
        pack.group = "secondary";
        pack.level = `Secondary · ${pack.level}`;
    } else if (pack.group === "academic") {
        pack.group = "secondary";
        pack.level = `Secondary · ${pack.level}`;
    } else if (COLLEGE_PACK_IDS.has(pack.id)) {
        pack.group = "college";
        pack.level = `College & University · ${pack.level}`;
    } else if (pack.group === "daily" || pack.group === "wife") {
        pack.group = "adult";
        pack.level = pack.level === "Daily life" ? "Daily Life & Adult" : `Daily Life & Adult · ${pack.level}`;
    }
    return pack;
}
ALL_PACKS.forEach(recategorizePack);
// Display order inside each category follows the learning pathway
// (e.g. Middle School shows Grade 7, then Grade 8, then the
// Grade 5-6 transition packs), regardless of definition order.
const packDisplayRank = (pack) =>
    pack.id.startsWith("grade7-") ? 0
    : pack.id.startsWith("grade8-") ? 1
    : pack.id.startsWith("primary-") ? 2
    : pack.id.startsWith("grade910-") ? 3
    : pack.id.startsWith("awl") ? 4
    : 5;
ALL_PACKS.sort((a, b) => packDisplayRank(a) - packDisplayRank(b));

/**
 * Recommended next pack: continue a started-but-unfinished pack first
 * (most progress), else the first untouched pack in pathway order.
 * Elementary starters (target <= 6, son's friend) start with
 * Elementary packs; daily-life learners (7-10/day, wife at 8) start
 * with Daily Life & Adult packs; others start at Middle School
 * (Grade 7) and move up through Secondary.
 */
export function recommendedPack(existingWordsLower, target, customPacks = []) {
    // A learner's own unfinished pack wins: they (or a parent) made it
    // for a reason. Built-in pathway order is unchanged after that.
    const inGroup = (packs, group) => packs.filter((pk) => pk.group === group);
    const elementary = inGroup(PRIMARY_PACKS, "elementary");
    const transition = inGroup(PRIMARY_PACKS, "middle");
    const grade8 = PATHWAY_PACKS.filter((pk) => pk.id.startsWith("grade8-"));
    const secondary = inGroup(PATHWAY_PACKS, "secondary");
    const adult = [...TOPIC_PACKS, ...inGroup(WIFE_PACKS, "adult")];
    const college = inGroup(WIFE_PACKS, "college");
    const order = target > 10
        ? [...customPacks, ...GRADE7_PACKS, ...grade8, ...transition, ...secondary, ...college, ...adult, ...elementary]
        : target <= 6
            ? [...customPacks, ...elementary, ...transition, ...adult, ...GRADE7_PACKS, ...grade8, ...secondary, ...college]
            : [...customPacks, ...adult, ...college, ...elementary, ...transition, ...GRADE7_PACKS, ...grade8, ...secondary];
    let best = null;
    for (const pack of order) {
        const left = remainingEntries(pack, existingWordsLower).length;
        const done = pack.words.length - left;
        if (left === 0) continue;
        if (done > 0 && (!best || done / pack.words.length > best.ratio)) {
            best = { pack, ratio: done / pack.words.length, done, left };
        }
    }
    if (best) return { ...best, reason: "Continue where you left off" };
    for (const pack of order) {
        const left = remainingEntries(pack, existingWordsLower).length;
        if (left > 0) return { pack, ratio: 0, done: 0, left, reason: "Start here" };
    }
    return null;
}

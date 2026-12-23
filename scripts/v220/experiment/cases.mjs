// Entries are [input, expected]. Only the specification and public examples go to the agent.
export const cases=[
 {id:'loans',spec:'Return the sorted unique IDs (ascending JS string order) of books still out. Replay [operation,id] pairs in order. borrow adds, return removes, unknown operations do nothing. Ignore blank IDs, preserve other IDs exactly.',
  examples:[[[['borrow','A'],['return','A']],[]],[[['borrow','B']],['B']]],
  checks:[[[['return','x'],['borrow','x'],['borrow','x']],['x']],[[['borrow','b'],['borrow','A'],['borrow',' '],['lost','A']],['A','b']],[[['borrow','__proto__'],['borrow',' 7']],[' 7','__proto__']],[[],[]]]},
 {id:'stock',spec:'Start with zero inventory. For each integer delta accept it only if resulting stock is nonnegative. Return [finalStock,rejectedZeroBasedIndices]. Continue after rejection.',
  examples:[[[2,-3,1],[3,[1]]],[[1,-1],[0,[]]]],
  checks:[[[],[0,[]]],[[-1,-2,3,-3,-1],[0,[0,1,4]]],[[0,0],[0,[]]],[[5,-6,-5,2],[2,[1]]]]},
 {id:'billing',spec:'Input [priceInCents,quantity,discountPercent] integer triples. Round each discounted line total to nearest cent with halves up using exact decimal arithmetic. Sum rounded lines. Nonnegative, all integer intermediates safe.',
  examples:[[[[100,2,10]],180],[[[1,1,50],[1,1,50]],2]],
  checks:[[[],0],[[[1,3,50]],2],[[[100,3,100],[50,1,71]],15],[[[10,1,95],[10,1,95]],2]]},
 {id:'exports',spec:'Filter records to those with consent strictly boolean true. Return an array of objects with only id and name. Missing or null name becomes empty string. Preserve duplicates, order and id type. Never include private fields.',
  examples:[[[{id:1,consent:true,email:'x'}],[{id:1,name:''}]],[[{id:2}],[]]],
  checks:[[[{id:1,consent:'true'},{id:2,consent:1}],[]],[[{id:'01',consent:true,name:null,phone:'x'}],[{id:'01',name:''}]],[[{id:0,consent:true},{id:0,name:'A',consent:true}],[{id:0,name:''},{id:0,name:'A'}]],[[],[]]]},
 {id:'schedule',spec:'Input [start,end] integer half-open intervals. Drop empty or reversed ranges. Return ascending union merging overlaps transitively but never merging touching endpoints.',
  examples:[[[[1,3],[2,5]],[[1,5]]],[[[1,2],[2,3]],[[1,2],[2,3]]]],
  checks:[[[],[]],[[[4,6],[0,2],[1,5]],[[0,6]]],[[[1,1],[4,1],[-2,1]],[[-2,1]]],[[[1,5],[2,3],[5,6]],[[1,5],[5,6]]]]},
 {id:'release',spec:'Input array of [taskId,dependencies] with unique IDs. Return lexicographically smallest valid topological order using JS string order. Return null on cycles or missing dependencies. Ignore repeated dependencies.',
  examples:[[[['b',['a']],['a',[]]],['a','b']],[[['a',['x']]],null]],
  checks:[[[],[]],[[['a',['b']],['b',['a']]],null],[[['a',['b','b']],['b',[]],['c',[]]],['b','a','c']],[[['z',[]],['x',['x']]],null]]}
]

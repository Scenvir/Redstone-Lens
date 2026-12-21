import java.io.*;
import java.nio.file.*;
import java.util.*;
import com.google.gson.Gson;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.piston.PistonMovingBlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;

class Experiment implements AutoCloseable {
  record Cell(int[] pos, String spec) {}
  record Machine(Cell[] cells, int[] max, double[] cart, int[] lever) {}
  record Plan(Machine[] machines, int ticks, int window) {}
  final Plan plan;
  final ServerLevel w;
  final PrintWriter trace, bodies, craters;
  final Map<BlockPos,String> previous = new HashMap<>();
  final Map<String,BlockState> parsed = new HashMap<>();
  final Map<BlockState,String> labels = new IdentityHashMap<>();
  final List<PrimedTnt> primed = new ArrayList<>();
  final List<Entity> carts = new ArrayList<>();
  final Random[] random = {new Random(0), new Random(0)};
  int explosions;
  int age = -1, warm;
  long start, sampling;
  final List<BlockPos> cobble = new ArrayList<>();
  int pending = -1;

  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    plan = new Gson().fromJson(Files.readString(Path.of("plan.json")), Plan.class);
    trace = new PrintWriter("vertical.tsv");
    bodies = new PrintWriter("bodies.tsv");
    craters = new PrintWriter("craters.tsv");
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  int base(int m){return 128+64*m;}
  BlockPos p(int m,int[] pos){return new BlockPos(pos[0],base(m)+pos[1],pos[2]);}
  void set(BlockPos at, BlockState state) {
    w.setBlock(at,state,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
  }
  void install() throws Exception {
    var field=ServerLevel.class.getDeclaredField("entityManager");
    field.setAccessible(true);
    var manager=field.get(w);
    var hook=manager.getClass().getDeclaredField("callbacks");
    hook.setAccessible(true);
    var original=hook.get(manager);
    hook.set(manager,java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
        new Class<?>[]{hook.getType()},(proxy,m,args)->{
      if(m.getName().equals("onCreated") && args[0] instanceof PrimedTnt t) {
        var r=random[t.getY()>180?1:0];
        double a=r.nextDouble()*(float)(Math.PI*2);
        t.setDeltaMovement(-0.02*Math.sin(a),0.2f,-0.02*Math.cos(a));
          if(plan.window==0)primed.add(t);
      }
      var result=m.invoke(original,args);
      // PrimedTnt.tick calls discard immediately before explode. Pin the
      // explosion's random stream here, independent of earlier world ticks.
      if(m.getName().equals("onDestroyed") && args[0] instanceof PrimedTnt t && t.getFuse()==0){
        // Regeneration often occurs in the fluid phase of the explosion
        // tick itself. A trace recorded only at tick end would miss it.
        int k=t.getY()>180?1:0;
        long begin=System.nanoTime();
        var max=plan.machines[k].max;
        if(plan.window==0)
          craters.print((age+1)+" "+k+" "+t.getX()+" "+(t.getY(.0625)-base(k))+" "+t.getZ());
        for(int x=0;x<=max[0];x++)for(int y=0;y<=max[1];y++)for(int z=0;z<=max[2];z++){
          var pos=new BlockPos(x,base(k)+y,z);
          if(!w.getBlockState(pos).is(Blocks.COBBLESTONE))continue;
          if(plan.window==0)craters.print(" "+x+","+y+","+z);
          else cobble.add(pos);
        }
        if(plan.window==0)craters.println();
        else {
          if(pending!=-1)throw new IllegalStateException("simultaneous blasts");
          pending=k;
          sampling+=System.nanoTime()-begin;
        }
        w.getRandom().setSeed(age+1);
        explosions++;
      }
      return result;
    }));
    var registry=w.registryAccess().lookupOrThrow(Registries.BLOCK);
    for(int k=0;k<plan.machines.length;k++){
      var machine=plan.machines[k];
      for(var cell:machine.cells){
        var st=parsed.get(cell.spec);
        if(st==null){
          st=BlockStateParser.parseForBlock(registry,cell.spec,false).blockState();
          parsed.put(cell.spec,st);
        }
        var pos=p(k,cell.pos);
        set(pos,st);
        if(st.is(Blocks.WATER)||st.is(Blocks.LAVA))
          w.scheduleTick(pos,st.getFluidState().getType(),st.is(Blocks.WATER)?5:30);
      }
      // Seal the collection opening at the projection boundary.
      set(new BlockPos(5,base(k)-1,5),Blocks.GLASS.defaultBlockState());
      var cart=EntityTypes.MINECART.create(w,EntitySpawnReason.TRIGGERED);
      var c=machine.cart;
      cart.setPos(c[0],base(k)+c[1],c[2]);
      if(!w.addFreshEntity(cart))throw new IllegalStateException("minecart");
      carts.add(cart);
    }
    if(plan.window==0)sample();
    for(int k=0;k<plan.machines.length;k++){
      var q=p(k,plan.machines[k].lever);
      ((LeverBlock)w.getBlockState(q).getBlock()).pull(w.getBlockState(q),w,q,null);
    }
  }
  void beforeTick(){
    if(age>=0)return;
    if(++warm>20000) throw new IllegalStateException("chunks");
    if(warm<30||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try{install();}catch(Exception e){throw new RuntimeException(e);}
  }
  <T extends Comparable<T>> String prop(BlockState st, Property<T> key){
    return key.getName()+"="+key.getName(st.getValue(key));
  }
  String describe(BlockState st){
    var label=labels.get(st);
    if(label!=null)return label;
    var id=BuiltInRegistries.BLOCK.getKey(st.getBlock()).getPath();
    var props=new ArrayList<String>();
    for (var key:st.getProperties()) props.add(prop(st,key));
    Collections.sort(props);
    label=id+(props.size()==0?"":"["+String.join(",",props)+"]");
    labels.put(st,label);
    return label;
  }
  void sample(){
    for(int k=0;k<plan.machines.length;k++) {
      var max=plan.machines[k].max;
      for(int x=0;x<=max[0];x++)for(int y=0;y<=max[1];y++)for(int z=0;z<=max[2];z++){
        var at = new BlockPos(x,base(k)+y,z);
        var st = w.getBlockState(at);
        String label=describe(st);
        if(st.is(Blocks.MOVING_PISTON)){
          var be=(PistonMovingBlockEntity)w.getBlockEntity(at);
          label="moving:"+describe(be.getMovedState());
        }
        var prev=previous.put(at,label);
        if(!label.equals(prev) && !(prev==null && st.isAir()))
          trace.println(age+" "+k+" "+x+" "+y+" "+z+" "+label);
      }
      var cart=carts.get(k);
      bodies.println(age+" "+k+" cart "+cart.getX()+" "+(cart.getY()-base(k))+" "+cart.getZ());
    }
    for(var t:primed)if(!t.isRemoved()){
      int k=t.getY()>180?1:0;
      var v=t.getDeltaMovement();
      bodies.println(age+" "+k+" "+t.getFuse()+" "+t.getX()+" "+(t.getY()-base(k))+" "+t.getZ()+" "+v.x+" "+v.y+" "+v.z);
    }
  }
  // Leave both machines running together. Exclude the extra block probes
  // and file output, and do not wait for the usual 20 TPS clock.
  boolean continuous(){
    if(pending!=-1){
      long begin=System.nanoTime();
      int broken=0;
      for(var p:cobble)if(w.getBlockState(p).isAir())broken++;
      craters.println(age+" "+pending+" "+broken);
      cobble.clear();
      pending=-1;
      sampling+=System.nanoTime()-begin;
    }
    if(age>=100 && (age-100)%plan.window==0){
      if(age>100)trace.println(age+" "+(System.nanoTime()-start-sampling)+" "+explosions);
      sampling=0;
      start=System.nanoTime();
    }
    return age>=plan.ticks;
  }
  boolean step(){
    if(age<0)return false;
    ++age;
    if(plan.window>0)return continuous();
    sample();
    if(age<plan.ticks)return false;
    if(explosions!=20) throw new IllegalStateException("explosions "+explosions);
    return true;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){trace.close();bodies.close();craters.close();}
}
